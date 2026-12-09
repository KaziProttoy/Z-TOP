import unittest
from datetime import date, timedelta
from unittest.mock import patch

from pydantic import ValidationError
from sqlalchemy import create_engine, select
from sqlalchemy.orm import Session
from sqlalchemy.pool import StaticPool

from app.main import _student_photo_available, register, update_student_profile
from app.models import Base, User
from app.schemas import RegisterInput, StudentProfileInput


class RegistrationTests(unittest.TestCase):
    def test_known_profile_photo_extension_skips_storage_probes(self):
        engine = create_engine(
            "sqlite://",
            connect_args={"check_same_thread": False},
            poolclass=StaticPool,
        )
        Base.metadata.create_all(engine)
        try:
            with Session(engine) as db:
                user = User(
                    email="alex@example.com",
                    name="Alex Morgan",
                    password_salt="salt",
                    password_hash="hash",
                    profile_photo_extension=".webp",
                )
                db.add(user)
                db.commit()

                with (
                    patch("app.main.storage.configured", return_value=True),
                    patch("app.main.storage.download") as download,
                ):
                    self.assertTrue(_student_photo_available(user, db))

                download.assert_not_called()
        finally:
            Base.metadata.drop_all(engine)
            engine.dispose()

    def test_legacy_profile_photo_extension_is_cached_from_storage_listing(self):
        engine = create_engine(
            "sqlite://",
            connect_args={"check_same_thread": False},
            poolclass=StaticPool,
        )
        Base.metadata.create_all(engine)
        try:
            with Session(engine) as db:
                user = User(
                    email="alex@example.com",
                    name="Alex Morgan",
                    password_salt="salt",
                    password_hash="hash",
                )
                db.add(user)
                db.commit()
                photo_name = f"{user.id}.png"

                with (
                    patch("app.main.storage.configured", return_value=True),
                    patch("app.main.storage.list_files", return_value=[{"name": photo_name}]) as list_files,
                    patch("app.main.storage.download") as download,
                ):
                    self.assertTrue(_student_photo_available(user, db))

                self.assertEqual(user.profile_photo_extension, ".png")
                list_files.assert_called_once_with("profile-photos", str(user.id))
                download.assert_not_called()
        finally:
            Base.metadata.drop_all(engine)
            engine.dispose()

    def test_registration_persists_date_of_birth_and_gender(self):
        engine = create_engine(
            "sqlite://",
            connect_args={"check_same_thread": False},
            poolclass=StaticPool,
        )
        Base.metadata.create_all(engine)
        try:
            payload = RegisterInput(
                first_name="  Alex ",
                last_name="Morgan  ",
                date_of_birth=date(2000, 1, 2),
                gender="female",
                email="alex@example.com",
                password="a-strong-password",
            )
            with Session(engine) as db:
                result = register(payload, db)
                user = db.scalar(select(User).where(User.email == "alex@example.com"))

            self.assertIsNotNone(user)
            self.assertEqual(user.name, "Alex Morgan")
            self.assertEqual(user.date_of_birth, date(2000, 1, 2))
            self.assertEqual(user.gender, "female")
            self.assertEqual(result["user"]["dateOfBirth"], "2000-01-02")
            self.assertEqual(result["user"]["gender"], "female")
        finally:
            Base.metadata.drop_all(engine)
            engine.dispose()

    def test_registration_rejects_blank_names_future_birth_dates_and_other_genders(self):
        valid = {
            "first_name": "Alex",
            "last_name": "Morgan",
            "date_of_birth": date.today(),
            "gender": "male",
            "email": "alex@example.com",
            "password": "a-strong-password",
        }
        for update in (
            {"first_name": "  "},
            {"date_of_birth": date.today() + timedelta(days=1)},
            {"gender": "other"},
        ):
            with self.subTest(update=update), self.assertRaises(ValidationError):
                RegisterInput(**(valid | update))

    def test_existing_profile_can_set_gender_for_study_space_photo(self):
        engine = create_engine(
            "sqlite://",
            connect_args={"check_same_thread": False},
            poolclass=StaticPool,
        )
        Base.metadata.create_all(engine)
        try:
            with Session(engine) as db:
                register(
                    RegisterInput(
                        first_name="Alex",
                        last_name="Morgan",
                        date_of_birth=date(2000, 1, 2),
                        gender="female",
                        email="alex@example.com",
                        password="a-strong-password",
                    ),
                    db,
                )
                user = db.scalar(select(User).where(User.email == "alex@example.com"))
                self.assertIsNotNone(user)
                user.gender = None

                with patch("app.main._student_photo_available", return_value=False):
                    result = update_student_profile(
                        StudentProfileInput(name="Alex Morgan", gender="male"),
                        user,
                        db,
                    )

                self.assertEqual(user.gender, "male")
                self.assertEqual(result["gender"], "male")
        finally:
            Base.metadata.drop_all(engine)
            engine.dispose()


if __name__ == "__main__":
    unittest.main()
