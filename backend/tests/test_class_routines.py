import unittest
from datetime import time

from fastapi import HTTPException
from pydantic import ValidationError
from sqlalchemy import create_engine
from sqlalchemy.orm import Session
from sqlalchemy.pool import StaticPool

from app.main import (
    create_class_routine,
    create_class_routine_batch,
    delete_class_routine,
    list_class_routines,
    update_class_routine,
)
from app.models import Base, Course, User
from app.schemas import ClassRoutineBatchInput, ClassRoutineInput


class ClassRoutineTests(unittest.TestCase):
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
        self.db.flush()
        self.course = Course(owner_id=self.user.id, code="BIO101", title="Biology")
        self.other_course = Course(
            owner_id=self.other_user.id,
            code="CHEM101",
            title="Chemistry",
        )
        self.db.add_all([self.course, self.other_course])
        self.db.commit()

    def tearDown(self):
        self.db.close()
        Base.metadata.drop_all(self.engine)
        self.engine.dispose()

    def payload(self, **overrides):
        values = {
            "course_id": self.course.id,
            "weekday": 0,
            "start_time": time(9),
            "end_time": time(10),
            "location": "Room 12",
        }
        values.update(overrides)
        return ClassRoutineInput(**values)

    def test_create_and_list_routine_sorts_by_weekday_and_time(self):
        later = create_class_routine(
            self.payload(weekday=1, start_time=time(10), end_time=time(11)),
            self.user,
            self.db,
        )
        earlier = create_class_routine(
            self.payload(start_time=time(9), end_time=time(10)),
            self.user,
            self.db,
        )
        self.assertEqual(earlier["courseCode"], "BIO101")
        self.assertEqual(earlier["startTime"], "09:00")
        self.assertEqual(earlier["location"], "Room 12")
        self.assertEqual(
            [item["id"] for item in list_class_routines(self.user, self.db)],
            [earlier["id"], later["id"]],
        )

    def test_overlapping_classes_are_rejected_but_adjacent_classes_are_allowed(self):
        create_class_routine(
            self.payload(start_time=time(9), end_time=time(10)),
            self.user,
            self.db,
        )
        adjacent = create_class_routine(
            self.payload(start_time=time(10), end_time=time(11)),
            self.user,
            self.db,
        )
        self.assertEqual(adjacent["startTime"], "10:00")

        with self.assertRaises(HTTPException) as error:
            create_class_routine(
                self.payload(start_time=time(9, 30), end_time=time(10, 30)),
                self.user,
                self.db,
            )
        self.assertEqual(error.exception.status_code, 409)

    def test_batch_create_saves_individual_times_and_rooms_per_day(self):
        payload = ClassRoutineBatchInput(
            course_id=self.course.id,
            entries=[
                {
                    "weekday": 0,
                    "start_time": time(9),
                    "end_time": time(10),
                    "location": "Room 12",
                },
                {
                    "weekday": 2,
                    "start_time": time(13),
                    "end_time": time(14, 30),
                    "location": "Lab 3",
                },
            ],
        )

        created = create_class_routine_batch(payload, self.user, self.db)

        self.assertEqual(
            [(item["weekday"], item["startTime"], item["endTime"], item["location"]) for item in created],
            [(0, "09:00", "10:00", "Room 12"), (2, "13:00", "14:30", "Lab 3")],
        )

    def test_batch_create_is_atomic_when_a_selected_day_conflicts(self):
        create_class_routine(
            self.payload(weekday=0, start_time=time(9), end_time=time(10)),
            self.user,
            self.db,
        )
        payload = ClassRoutineBatchInput(
            course_id=self.course.id,
            entries=[
                {
                    "weekday": 0,
                    "start_time": time(9, 30),
                    "end_time": time(10, 30),
                },
                {
                    "weekday": 2,
                    "start_time": time(13),
                    "end_time": time(14),
                },
            ],
        )

        with self.assertRaises(HTTPException) as error:
            create_class_routine_batch(payload, self.user, self.db)

        self.assertEqual(error.exception.status_code, 409)
        self.assertEqual(len(list_class_routines(self.user, self.db)), 1)

    def test_batch_payload_rejects_duplicate_weekdays(self):
        with self.assertRaises(ValidationError):
            ClassRoutineBatchInput(
                course_id=self.course.id,
                entries=[
                    {"weekday": 1, "start_time": time(9), "end_time": time(10)},
                    {"weekday": 1, "start_time": time(11), "end_time": time(12)},
                ],
            )

    def test_routine_entries_are_owner_scoped_and_editable(self):
        created = create_class_routine(
            self.payload(),
            self.user,
            self.db,
        )
        updated = update_class_routine(
            created["id"],
            self.payload(
                course_id=self.course.id,
                weekday=2,
                start_time=time(13),
                end_time=time(14),
                location="Room 4",
            ),
            self.user,
            self.db,
        )
        self.assertEqual(updated["weekday"], 2)
        self.assertEqual(updated["location"], "Room 4")
        self.assertEqual(list_class_routines(self.other_user, self.db), [])

        with self.assertRaises(HTTPException) as error:
            delete_class_routine(created["id"], self.other_user, self.db)
        self.assertEqual(error.exception.status_code, 404)

        self.assertEqual(delete_class_routine(created["id"], self.user, self.db), {"deleted": True})
        self.assertEqual(list_class_routines(self.user, self.db), [])

    def test_users_cannot_add_another_users_course_to_their_routine(self):
        with self.assertRaises(HTTPException) as error:
            create_class_routine(
                self.payload(course_id=self.other_course.id),
                self.user,
                self.db,
            )
        self.assertEqual(error.exception.status_code, 404)
        self.assertEqual(list_class_routines(self.user, self.db), [])


if __name__ == "__main__":
    unittest.main()
