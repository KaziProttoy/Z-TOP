import unittest
from datetime import datetime

from sqlalchemy import create_engine
from sqlalchemy.orm import Session
from sqlalchemy.pool import StaticPool

from app.main import record_course_access
from app.models import Base, Course, User


class CourseAccessTests(unittest.TestCase):
    def test_record_course_access_persists_timestamp_for_owner(self):
        engine = create_engine(
            "sqlite://",
            connect_args={"check_same_thread": False},
            poolclass=StaticPool,
        )
        Base.metadata.create_all(engine)
        try:
            with Session(engine) as db:
                user = User(
                    email="student@example.com",
                    name="Student",
                    password_salt="salt",
                    password_hash="hash",
                )
                db.add(user)
                db.flush()
                course = Course(
                    owner_id=user.id,
                    code="SE 101",
                    title="Introduction to Software Engineering",
                )
                db.add(course)
                db.commit()
                db.refresh(course)

                result = record_course_access(course.id, user, db)

                db.refresh(course)
                self.assertIsNotNone(course.last_accessed_at)
                self.assertIsNotNone(
                    datetime.fromisoformat(result["lastAccessedAt"])
                )
        finally:
            Base.metadata.drop_all(engine)
            engine.dispose()


if __name__ == "__main__":
    unittest.main()
