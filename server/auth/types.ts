/*
 * Author: Jan Sultan | Email: jgsultan@student.apc.edu.ph
 * Created Date: 20261212
 */
// Mirrors src/lib/staff-auth.ts so the browser and the backend agree on role names.
export type StaffRole = "admin" | "registrar" | "teacher" | "academic_coordinator";
export type StaffAccess = StaffRole | "password-change";
export const STAFF_ROLES: readonly StaffRole[] = ["admin", "registrar", "teacher", "academic_coordinator"];
