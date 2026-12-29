import Link from "next/link";
import { BookOpenCheck } from "lucide-react";
import { StudyTitle } from "@/components/StudyTitle";

interface AuthShellProps {
  title: string;
  subtitle: string;
  alternateText: string;
  alternateLabel: string;
  alternateHref: string;
  children: React.ReactNode;
}

export function AuthShell({
  title,
  subtitle,
  alternateText,
  alternateLabel,
  alternateHref,
  children,
}: AuthShellProps) {
  return (
    <main className="auth-page">
      <section className="auth-brand" aria-labelledby="auth-brand-title">
        <div className="auth-brand-mark" aria-hidden="true">
          <BookOpenCheck size={28} strokeWidth={1.8} />
        </div>
        <div>
          <p className="auth-brand-kicker">页注 · 考前复习</p>
          <StudyTitle as="h1" id="auth-brand-title" />
          <p className="auth-brand-note">按课件页码核对薄弱点，用新题复测。</p>
        </div>
      </section>

      <section className="auth-form-panel" aria-labelledby="auth-form-title">
        <header className="auth-form-header">
          <h2 id="auth-form-title">{title}</h2>
          <p>{subtitle}</p>
        </header>
        {children}
        <p className="auth-alternate">
          {alternateText}
          <Link href={alternateHref}>{alternateLabel}</Link>
        </p>
      </section>
    </main>
  );
}
