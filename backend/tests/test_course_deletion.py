import tempfile
import unittest
from datetime import datetime
from pathlib import Path
from unittest.mock import patch

from sqlalchemy import create_engine, select
from sqlalchemy.orm import Session
from sqlalchemy.pool import StaticPool

from fastapi import HTTPException

from app.main import delete_course
from app.models import (
    Base,
    ChatMessage,
    ChatSession,
    Course,
    CourseDocument,
    FlashcardDeck,
    Quiz,
    StudySession,
    Task,
    User,
)


class CourseDeletionTests(unittest.TestCase):
    def test_cannot_delete_another_users_course(self):
        engine = create_engine(
            "sqlite://",
            connect_args={"check_same_thread": False},
            poolclass=StaticPool,
        )
        Base.metadata.create_all(engine)
        try:
            with Session(engine) as db:
                owner = User(
                    email="owner@example.com",
                    name="Owner",
                    password_salt="salt",
                    password_hash="hash",
                )
                other_user = User(
                    email="other@example.com",
                    name="Other",
                    password_salt="salt",
                    password_hash="hash",
                )
                db.add_all([owner, other_user])
                db.flush()
                course = Course(owner_id=owner.id, code="BIO101", title="Biology")
                db.add(course)
                db.commit()
                course_id = course.id

                with self.assertRaises(HTTPException) as raised:
                    delete_course(course_id, other_user, db)

                self.assertEqual(raised.exception.status_code, 404)
                self.assertIsNotNone(db.get(Course, course_id))
        finally:
            Base.metadata.drop_all(engine)
            engine.dispose()

    def test_deletes_course_content_and_preserves_unlinked_tasks_and_study_sessions(self):
        engine = create_engine(
            "sqlite://",
            connect_args={"check_same_thread": False},
            poolclass=StaticPool,
        )
        Base.metadata.create_all(engine)
        try:
            with Session(engine) as db, tempfile.TemporaryDirectory() as temporary_directory:
                user = User(
                    email="student@example.com",
                    name="Student",
                    password_salt="salt",
                    password_hash="hash",
                )
                db.add(user)
                db.flush()
                course = Course(owner_id=user.id, code="BIO101", title="Biology")
                db.add(course)
                db.flush()
                document = CourseDocument(
                    course_id=course.id,
                    file_name="notes.txt",
                    content="Course notes",
                    pages_json="[[1, \"Course notes\"]]",
                )
                deck = FlashcardDeck(course_id=course.id, topic="Cells", cards_json="[]")
                quiz = Quiz(course_id=course.id, title="Cells", questions_json="[]")
                task = Task(
                    owner_id=user.id,
                    course_id=course.id,
                    title="Review cells",
                    due_date=datetime(2026, 12, 4),
                )
                study_session = StudySession(owner_id=user.id, course_id=course.id, minutes=20)
                chat_session = ChatSession(user_id=user.id, course_id=course.id, title="Review")
                chat_session.messages.append(ChatMessage(role="user", content="Explain cells"))
                db.add_all([document, deck, quiz, task, study_session, chat_session])
                db.flush()
                course_id = course.id
                document_id = document.id
                task_id = task.id
                study_session_id = study_session.id
                chat_session_id = chat_session.id
                original_file = Path(temporary_directory) / f"{document.id}.txt"
                original_file.write_text("Course notes", encoding="utf-8")
                db.commit()

                with (
                    patch("app.main.UPLOAD_DIR", Path(temporary_directory)),
                    patch("app.main.storage.configured", return_value=False),
                    patch("app.main.ai.delete_document_chunks") as delete_chunks,
                ):
                    result = delete_course(course_id, user, db)

                self.assertEqual(result, {"deleted": True})
                self.assertIsNone(db.get(Course, course_id))
                self.assertIsNone(db.get(CourseDocument, document_id))
                self.assertIsNone(db.get(FlashcardDeck, deck.id))
                self.assertIsNone(db.get(Quiz, quiz.id))
                self.assertIsNone(db.get(ChatSession, chat_session_id))
                self.assertEqual(
                    db.scalar(select(ChatMessage).where(ChatMessage.session_id == chat_session_id)),
                    None,
                )
                self.assertIsNone(db.get(Task, task_id).course_id)
                self.assertIsNone(db.get(StudySession, study_session_id).course_id)
                self.assertFalse(original_file.exists())
                delete_chunks.assert_called_once_with(user.id, course_id, document_id)
        finally:
            Base.metadata.drop_all(engine)
            engine.dispose()


if __name__ == "__main__":
    unittest.main()
