import unittest
from unittest.mock import patch

from fastapi import HTTPException
from sqlalchemy import create_engine, select
from sqlalchemy.orm import Session
from sqlalchemy.pool import StaticPool

from app.main import (
    create_general_chat_session,
    delete_general_chat_session,
    general_chat,
    get_general_chat_session,
    list_general_chat_sessions,
)
from app.models import Base, GeneralChatMessage, GeneralChatSession, User
from app.schemas import GeneralChatInput, GeneralChatSessionInput


class GeneralChatHistoryTests(unittest.TestCase):
    def setUp(self):
        self.engine = create_engine(
            "sqlite://",
            connect_args={"check_same_thread": False},
            poolclass=StaticPool,
        )
        Base.metadata.create_all(self.engine)
        self.db = Session(self.engine)
        self.user = User(
            email="student@example.com",
            name="Student",
            password_salt="salt",
            password_hash="hash",
        )
        self.db.add(self.user)
        self.db.commit()

    def tearDown(self):
        self.db.close()
        self.engine.dispose()

    def test_persists_chat_messages_and_attachment_context(self):
        with (
            patch("app.main.ai.groq_ready", return_value=True),
            patch(
                "app.main.ai.general_answer",
                side_effect=[
                    {"answer": "The image contains a diagram.", "citations": []},
                    {"answer": "It shows the relationship between the parts.", "citations": []},
                ],
            ) as answer,
        ):
            created = create_general_chat_session(
                GeneralChatSessionInput(title="Read this diagram"),
                user=self.user,
                db=self.db,
            )
            first = general_chat(
                GeneralChatInput(
                    question="Read this diagram",
                    session_id=created["id"],
                    attachment_name="diagram.png",
                    attachment_text="A diagram with three labeled parts.",
                ),
                user=self.user,
                db=self.db,
            )
            follow_up = general_chat(
                GeneralChatInput(question="Explain the relationship.", session_id=created["id"]),
                user=self.user,
                db=self.db,
            )

        self.assertEqual(first["sessionId"], created["id"])
        self.assertEqual(follow_up["sessionId"], created["id"])
        self.assertIn("A diagram with three labeled parts.", answer.call_args_list[1].args[1][0]["content"])
        self.assertEqual(
            len(list(self.db.scalars(select(GeneralChatMessage).where(GeneralChatMessage.session_id == created["id"])))),
            4,
        )

        saved = get_general_chat_session(created["id"], user=self.user, db=self.db)
        self.assertEqual(saved["messages"][0]["attachmentName"], "diagram.png")
        self.assertEqual(saved["messages"][1]["text"], "The image contains a diagram.")
        self.assertEqual(list_general_chat_sessions(user=self.user, db=self.db)[0]["id"], created["id"])

    def test_saved_chat_is_private_to_its_owner(self):
        with patch("app.main.ai.groq_ready", return_value=True):
            created = create_general_chat_session(
                GeneralChatSessionInput(title="Private conversation"),
                user=self.user,
                db=self.db,
            )
        other_user = User(
            email="other@example.com",
            name="Other",
            password_salt="salt",
            password_hash="hash",
        )
        self.db.add(other_user)
        self.db.commit()

        with self.assertRaises(HTTPException) as error:
            get_general_chat_session(created["id"], user=other_user, db=self.db)

        self.assertEqual(error.exception.status_code, 404)

    def test_owner_can_delete_saved_chat_and_its_messages(self):
        with patch("app.main.ai.groq_ready", return_value=True):
            created = create_general_chat_session(
                GeneralChatSessionInput(title="Delete this conversation"),
                user=self.user,
                db=self.db,
            )
        self.db.add(
            GeneralChatMessage(
                session_id=created["id"],
                role="user",
                content="This message should be removed with the chat.",
            )
        )
        self.db.commit()

        self.assertEqual(
            delete_general_chat_session(created["id"], user=self.user, db=self.db),
            {"deleted": True},
        )
        self.assertIsNone(self.db.get(GeneralChatSession, created["id"]))
        self.assertEqual(
            list(
                self.db.scalars(
                    select(GeneralChatMessage).where(
                        GeneralChatMessage.session_id == created["id"]
                    )
                )
            ),
            [],
        )


if __name__ == "__main__":
    unittest.main()
