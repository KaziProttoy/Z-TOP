import unittest
from datetime import datetime, time, timedelta, timezone
from unittest.mock import patch

from sqlalchemy import create_engine
from sqlalchemy.orm import Session
from sqlalchemy.pool import StaticPool

from app.main import get_reminders
from app.models import Base, StudySession, Task, User


class ReminderTests(unittest.TestCase):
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
        self.other_user = User(
            email="other@example.com",
            name="Other",
            password_salt="salt",
            password_hash="hash",
        )
        self.db.add_all([self.user, self.other_user])
        self.db.commit()

    def tearDown(self):
        self.db.close()
        Base.metadata.drop_all(self.engine)
        self.engine.dispose()

    def test_reminders_include_owned_nearby_deadlines_and_low_study_nudge(self):
        today = datetime.now(timezone.utc).date()
        self.db.add_all([
            Task(
                owner_id=self.user.id,
                title="Overdue assignment",
                due_date=datetime.combine(today - timedelta(days=1), time(12)),
            ),
            Task(
                owner_id=self.user.id,
                title="Upcoming exam",
                due_date=datetime.combine(today + timedelta(days=3), time(12)),
            ),
            Task(
                owner_id=self.user.id,
                title="Later assignment",
                due_date=datetime.combine(today + timedelta(days=8), time(12)),
            ),
            Task(
                owner_id=self.user.id,
                title="Completed task",
                due_date=datetime.combine(today + timedelta(days=1), time(12)),
                status="COMPLETED",
            ),
            Task(
                owner_id=self.other_user.id,
                title="Another student's exam",
                due_date=datetime.combine(today + timedelta(days=1), time(12)),
            ),
        ])
        self.db.commit()

        reminders = get_reminders(0, self.user, self.db)

        self.assertEqual(
            [(item["title"], item["daysUntil"]) for item in reminders["deadlines"]],
            [("Overdue assignment", -1), ("Upcoming exam", 3)],
        )
        self.assertEqual(reminders["studyReminder"]["minutesToday"], 0)
        self.assertFalse(reminders["studyReminder"]["aiGenerated"])
        self.assertIn("No study time is logged today", reminders["studyReminder"]["message"])

    def test_ai_suggestion_is_used_when_study_time_is_below_goal(self):
        today = datetime.now(timezone.utc).date()
        self.db.add(
            StudySession(
                owner_id=self.user.id,
                minutes=15,
                studied_at=datetime.now(timezone.utc).replace(tzinfo=None)
                - timedelta(minutes=10),
            )
        )
        self.db.commit()

        with (
            patch("app.main.ai.groq_ready", return_value=True),
            patch(
                "app.main.ai.generate_json",
                return_value={"message": "Focus on one topic for 25 minutes."},
            ) as generate_json,
        ):
            reminders = get_reminders(0, self.user, self.db)

        self.assertEqual(reminders["studyReminder"]["minutesToday"], 15)
        self.assertTrue(reminders["studyReminder"]["aiGenerated"])
        self.assertEqual(
            reminders["studyReminder"]["message"],
            "Focus on one topic for 25 minutes.",
        )
        prompt = generate_json.call_args.args[0]
        self.assertNotIn(self.user.email, prompt)

    def test_study_reminder_clears_after_daily_goal_is_met(self):
        today = datetime.now(timezone.utc).date()
        self.db.add(
            StudySession(
                owner_id=self.user.id,
                minutes=30,
                studied_at=datetime.now(timezone.utc).replace(tzinfo=None)
                - timedelta(minutes=10),
            )
        )
        self.db.commit()

        reminders = get_reminders(0, self.user, self.db)

        self.assertIsNone(reminders["studyReminder"])


if __name__ == "__main__":
    unittest.main()
