
import { pool } from "../../config/database.js";
import { verifyPassword } from "../../security/password.js";

export interface AuthenticatedUser {
  id: string;
  name: string;
  email: string;
  systemRole: "admin" | "user";
}

interface UserRecord {
  id: string;
  name: string;
  email: string;
  password_hash: string | null;
  system_role: "admin" | "user";
  is_active: boolean;
}

export async function authenticateUser(
  email: string,
  password: string,
): Promise<AuthenticatedUser | null> {
  const normalizedEmail = email.trim().toLowerCase();

  const result = await pool.query<UserRecord>(
    `SELECT id, name, email, password_hash, system_role, is_active
       FROM users
      WHERE LOWER(email) = $1
      LIMIT 1`,
    [normalizedEmail],
  );

  const user = result.rows[0];

  if (!user || !user.is_active || !user.password_hash) {
    return null;
  }

  const passwordIsValid = await verifyPassword(
    password,
    user.password_hash,
  );

  if (!passwordIsValid) {
    return null;
  }

  if (user.system_role !== "admin") {
    const access = await pool.query<{ has_active_nucleus: boolean; has_membership: boolean }>(
      `SELECT
         EXISTS (
           SELECT 1 FROM nucleus_members nm
           INNER JOIN nuclei n ON n.id = nm.nucleus_id
           WHERE nm.user_id = $1 AND nm.is_active = TRUE
             AND n.is_active = TRUE AND n.status = 'active'
         ) AS has_active_nucleus,
         EXISTS (
           SELECT 1 FROM nucleus_members nm
           WHERE nm.user_id = $1 AND nm.is_active = TRUE
         ) AS has_membership`,
      [user.id],
    );
    if (access.rows[0]?.has_membership && !access.rows[0]?.has_active_nucleus) {
      throw new Error("NUCLEUS_INACTIVE");
    }
  }

  await pool.query(
    `UPDATE users
        SET last_login_at = NOW(),
            updated_at = NOW()
      WHERE id = $1`,
    [user.id],
  );

  return {
    id: user.id,
    name: user.name,
    email: user.email,
    systemRole: user.system_role,
  };
}
