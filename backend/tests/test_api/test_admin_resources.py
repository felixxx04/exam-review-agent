from __future__ import annotations

import pytest

from app.db.models import User
from app.services.auth_service import AuthService, hash_password


async def _make_admin(authenticated_user):
    authenticated_user.role = "admin"
    authenticated_user.display_name = "Administrator"
    authenticated_user.is_disabled = False


@pytest.mark.asyncio
async def test_admin_invite_list_is_paginated_and_does_not_expose_code_hash(
    client_with_db, db_session, authenticated_user
):
    await _make_admin(authenticated_user)
    service = AuthService(db_session)
    first = await service.create_invite(actor=authenticated_user, max_uses=1)
    second = await service.create_invite(actor=authenticated_user, max_uses=2)

    response = await client_with_db.get("/api/admin/invites?offset=1&limit=1")

    assert response.status_code == 200
    body = response.json()
    assert body["meta"] == {"total": 2, "offset": 1, "limit": 1}
    assert len(body["data"]) == 1
    assert body["data"][0]["id"] == first.invite.id
    assert "code" not in body["data"][0]
    assert "code_hash" not in body["data"][0]
    serialized = response.text
    assert second.code not in serialized
    assert first.invite.code_hash not in serialized


@pytest.mark.asyncio
async def test_admin_user_list_is_paginated_and_does_not_expose_credentials(
    client_with_db, db_session, authenticated_user
):
    await _make_admin(authenticated_user)
    users = [
        User(
            username=f"student_{index}",
            hashed_password=f"secret-hash-{index}",
            display_name=f"Student {index}",
            role="user",
        )
        for index in range(2)
    ]
    db_session.add_all(users)
    await db_session.commit()

    response = await client_with_db.get("/api/admin/users?offset=1&limit=1")

    assert response.status_code == 200
    body = response.json()
    assert body["meta"] == {"total": 3, "offset": 1, "limit": 1}
    assert len(body["data"]) == 1
    record = body["data"][0]
    assert {"id", "username", "display_name", "role", "is_disabled"} <= record.keys()
    assert "hashed_password" not in record
    assert "password" not in record
    assert "token" not in record
    assert "secret-hash" not in response.text


@pytest.mark.asyncio
async def test_regular_user_cannot_list_admin_resources(
    client_with_db, authenticated_user
):
    invites = await client_with_db.get("/api/admin/invites")
    users = await client_with_db.get("/api/admin/users")

    assert invites.status_code == 403
    assert users.status_code == 403
    assert invites.json()["error"]["code"] == "FORBIDDEN"
    assert users.json()["error"]["code"] == "FORBIDDEN"


@pytest.mark.asyncio
async def test_admin_cannot_disable_self(client_with_db, authenticated_user):
    await _make_admin(authenticated_user)

    response = await client_with_db.patch(
        f"/api/auth/users/{authenticated_user.id}",
        json={"disabled": True},
    )

    assert response.status_code == 409
    assert response.json()["error"]["code"] == "CONFLICT"


@pytest.mark.asyncio
async def test_service_preserves_last_enabled_admin(db_session, authenticated_user):
    await _make_admin(authenticated_user)
    authenticated_user.is_disabled = True
    await db_session.commit()
    target = User(
        username="only_admin",
        hashed_password=hash_password("Admin-pass-123"),
        display_name="Only Admin",
        role="admin",
    )
    db_session.add(target)
    await db_session.commit()
    # Use an enabled admin actor that is not represented in the database to
    # exercise the invariant when the target is the only enabled admin.
    actor = User(id=99999, username="detached-admin", role="admin", is_disabled=False)
    service = AuthService(db_session)

    with pytest.raises(Exception) as error:
        await service.set_user_disabled(actor=actor, user_id=target.id, disabled=True)

    assert getattr(error.value, "code", None) == "CONFLICT"


@pytest.mark.asyncio
async def test_disabling_already_disabled_admin_is_idempotent(
    db_session, authenticated_user
):
    await _make_admin(authenticated_user)
    target = User(
        username="disabled_admin",
        hashed_password=hash_password("Admin-pass-123"),
        display_name="Disabled Admin",
        role="admin",
        is_disabled=True,
    )
    db_session.add(target)
    await db_session.commit()

    updated = await AuthService(db_session).set_user_disabled(
        actor=authenticated_user,
        user_id=target.id,
        disabled=True,
    )

    assert updated.is_disabled is True
