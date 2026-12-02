import type { Metadata } from "next";
import Link from "next/link";
import "./globals.css";
import { getCurrentUser } from "@/lib/auth";
import { withUser } from "@/lib/db";
import { LogoutButton } from "@/components/LogoutButton";

export const metadata: Metadata = {
  title: "Pathwise — Job Tracker",
  description: "Track job applications with an assistant that tells you what to do next.",
};

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  const user = await getCurrentUser();
  let pending = 0;
  if (user) {
    const { rows } = await withUser(user.id, (db) =>
      db.query<{ n: string }>("SELECT count(*) AS n FROM agent_suggestions WHERE status = 'pending' AND expires_at > now()"));
    pending = Number(rows[0].n);
  }
  return (
    <html lang="en">
      <body>
        {user && (
          <header className="topbar">
            <Link href="/" className="brand">Pathwise</Link>
            <nav className="nav">
              <Link href="/">Dashboard</Link>
              <Link href="/board">Board</Link>
              <Link href="/applications">List</Link>
              <Link href="/approvals">
                Approvals{pending > 0 && <span className="badge">{pending}</span>}
              </Link>
              <Link href="/settings">Settings</Link>
            </nav>
            <span className="spacer" />
            <Link href="/applications/new" className="btn primary">+ Add job</Link>
            <span className="muted small">{user.email}</span>
            <LogoutButton />
          </header>
        )}
        <main>{children}</main>
      </body>
    </html>
  );
}
