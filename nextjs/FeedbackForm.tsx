"use client";

// Inline feedback form for Hedgewall (Next.js + Tailwind).
//
// Drop <FeedbackForm /> anywhere in a page/section. It POSTs to /api/feedback
// (the Route Handler in route.ts), which commits the response to your repo.
//
// To change the questions, edit ONLY the `FIELDS` array below. The component
// renders itself from it, and the Route Handler sanitizes fields generically.

import { useState } from "react";

// Exact tokens pulled from hedgewall.in:
//   gold accent  #f5c96e   ·   text-on-gold #14161a
//   dark surface #14161a   ·   page bg      #09090b
//   headline font: Newsreader (serif, light) · body font: Inter (inherited)
const GOLD = "#f5c96e";
const GOLD_HOVER = "#f7d68f";
const INK = "#14161a"; // text on gold / dark surface
const SERIF = '"Newsreader", Georgia, serif';

// ─────────────────────────────────────────────────────────────────────────
// EDIT THIS to change the form.
// type: "text" | "email" | "textarea" | "select" | "rating" | "checkbox"
// ─────────────────────────────────────────────────────────────────────────
type Field = {
  name: string;
  label: string;
  type: "text" | "email" | "textarea" | "select" | "rating" | "checkbox";
  required?: boolean;
  placeholder?: string;
  maxLength?: number;
  help?: string;
  options?: { value: string; label: string }[];
};

const TITLE = "Send feedback";
const DESCRIPTION = "Tell us what's working, what's off, or what you'd want next.";
const SUBMIT_LABEL = "Send feedback";
const ENDPOINT = "/api/feedback";
const HONEYPOT = "website";

const FIELDS: Field[] = [
  { name: "rating", label: "How would you rate Hedgewall so far?", type: "rating", required: true },
  {
    name: "category",
    label: "What is this about?",
    type: "select",
    options: [
      { value: "general", label: "General" },
      { value: "data", label: "Data accuracy (Greeks, IV, OI)" },
      { value: "chart", label: "Chart / layer / indicator issue" },
      { value: "feature", label: "Feature request" },
      { value: "bug", label: "Bug / something broke" },
      { value: "ux", label: "Usability / design" },
    ],
  },
  {
    name: "ticker",
    label: "Related instrument or screen",
    type: "text",
    placeholder: "e.g. NIFTY, BANKNIFTY, or /terminal",
    maxLength: 60,
    help: "Optional — helps us reproduce it.",
  },
  {
    name: "message",
    label: "Your feedback",
    type: "textarea",
    required: true,
    maxLength: 2000,
    placeholder: "What's on your mind…",
  },
  { name: "email", label: "Email", type: "email", maxLength: 120, placeholder: "Optional — only if you want a reply" },
  { name: "contactOk", label: "You may contact me about this feedback", type: "checkbox" },
];

type Status = { kind: "idle" | "ok" | "err"; msg?: string };

export default function FeedbackForm({ className = "" }: { className?: string }) {
  const [values, setValues] = useState<Record<string, string | number | boolean>>({});
  const [status, setStatus] = useState<Status>({ kind: "idle" });
  const [sending, setSending] = useState(false);

  const set = (name: string, value: string | number | boolean) =>
    setValues((v) => ({ ...v, [name]: value }));

  async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;

    // Rating fields render as buttons, so validate them manually (hidden inputs
    // are barred from native constraint validation).
    const missingRating = FIELDS.find(
      (f) => f.type === "rating" && f.required && !(typeof values[f.name] === "number" && (values[f.name] as number) >= 1)
    );
    if (missingRating) {
      setStatus({ kind: "err", msg: `Please answer: ${missingRating.label}` });
      return;
    }
    if (!form.reportValidity()) return;

    // honeypot: a real user never fills this
    if ((form.elements.namedItem(HONEYPOT) as HTMLInputElement)?.value) {
      setStatus({ kind: "ok", msg: "Thanks! Your feedback was recorded." });
      form.reset();
      setValues({});
      return;
    }

    const payload = {
      ...values,
      page: typeof window !== "undefined" ? window.location.href : "",
      userAgent: typeof navigator !== "undefined" ? navigator.userAgent : "",
    };

    setSending(true);
    setStatus({ kind: "idle" });
    try {
      const res = await fetch(ENDPOINT, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      if (!res.ok) throw new Error("Server responded " + res.status);
      setStatus({ kind: "ok", msg: "Thanks! Your feedback was recorded." });
      form.reset();
      setValues({});
    } catch (err) {
      console.error("[feedback]", err);
      setStatus({ kind: "err", msg: "Something went wrong. Please try again." });
    } finally {
      setSending(false);
    }
  }

  return (
    <form
      onSubmit={onSubmit}
      noValidate
      className={
        "w-full max-w-md flex flex-col gap-4 rounded-xl border border-white/10 " +
        "bg-[#14161a]/80 p-6 text-[#f5f7fa] backdrop-blur " +
        className
      }
    >
      <div>
        <h2
          className="text-2xl font-light tracking-tight"
          style={{ fontFamily: SERIF, letterSpacing: "-0.02em" }}
        >
          {TITLE}
        </h2>
        {DESCRIPTION && <p className="mt-1 text-sm text-neutral-400">{DESCRIPTION}</p>}
      </div>

      {FIELDS.map((f) => (
        <FieldRow key={f.name} field={f} value={values[f.name]} onChange={set} />
      ))}

      {/* honeypot */}
      <div aria-hidden className="absolute -left-[9999px] h-px w-px overflow-hidden">
        <label>
          Website
          <input type="text" name={HONEYPOT} tabIndex={-1} autoComplete="off" />
        </label>
      </div>

      <button
        type="submit"
        disabled={sending}
        style={{ backgroundColor: GOLD, color: INK }}
        onMouseEnter={(e) => (e.currentTarget.style.backgroundColor = GOLD_HOVER)}
        onMouseLeave={(e) => (e.currentTarget.style.backgroundColor = GOLD)}
        className="mt-1 rounded-lg px-4 py-2.5 text-sm font-semibold transition disabled:opacity-60"
      >
        {sending ? "Sending…" : SUBMIT_LABEL}
      </button>

      <p
        role="status"
        aria-live="polite"
        className={
          "min-h-[1.2em] text-sm " +
          (status.kind === "ok" ? "text-emerald-400" : status.kind === "err" ? "text-red-400" : "")
        }
      >
        {status.msg}
      </p>
    </form>
  );
}

function FieldRow({
  field: f,
  value,
  onChange,
}: {
  field: Field;
  value: string | number | boolean | undefined;
  onChange: (name: string, value: string | number | boolean) => void;
}) {
  const labelEl = (
    <span className="text-sm">
      {f.label}{" "}
      {f.required ? (
        <span className="text-red-400" title="Required">*</span>
      ) : (
        <span className="text-neutral-500">(optional)</span>
      )}
    </span>
  );

  const inputCls =
    "rounded-lg border border-white/10 bg-[#09090b]/60 px-3 py-2.5 text-sm text-[#f5f7fa] " +
    "placeholder:text-neutral-500 focus:border-[#f5c96e] focus:outline-none focus:ring-1 focus:ring-[#f5c96e]";

  if (f.type === "checkbox") {
    return (
      <label className="flex items-center gap-2 text-sm">
        <input
          type="checkbox"
          name={f.name}
          checked={value === true}
          onChange={(e) => onChange(f.name, e.target.checked)}
          style={{ accentColor: GOLD }}
          className="h-4 w-4"
        />
        {f.label}
      </label>
    );
  }

  if (f.type === "rating") {
    return (
      <div className="flex flex-col gap-1.5">
        {labelEl}
        <StarRating
          value={typeof value === "number" ? value : 0}
          onChange={(n) => onChange(f.name, n)}
          name={f.name}
        />
      </div>
    );
  }

  return (
    <label className="flex flex-col gap-1.5">
      {labelEl}
      {f.type === "textarea" ? (
        <textarea
          name={f.name}
          rows={4}
          required={f.required}
          maxLength={f.maxLength}
          placeholder={f.placeholder}
          value={(value as string) ?? ""}
          onChange={(e) => onChange(f.name, e.target.value)}
          className={inputCls + " resize-y"}
        />
      ) : f.type === "select" ? (
        <select
          name={f.name}
          required={f.required}
          value={(value as string) ?? ""}
          onChange={(e) => onChange(f.name, e.target.value)}
          className={inputCls}
        >
          {!f.required && <option value="">Choose…</option>}
          {f.options?.map((o) => (
            <option key={o.value} value={o.value}>
              {o.label}
            </option>
          ))}
        </select>
      ) : (
        <input
          type={f.type}
          name={f.name}
          required={f.required}
          maxLength={f.maxLength}
          placeholder={f.placeholder}
          value={(value as string) ?? ""}
          onChange={(e) => onChange(f.name, e.target.value)}
          className={inputCls}
        />
      )}
      {f.help && <span className="text-xs text-neutral-500">{f.help}</span>}
    </label>
  );
}

function StarRating({
  value,
  onChange,
  name,
}: {
  value: number;
  onChange: (n: number) => void;
  name: string;
}) {
  const [hover, setHover] = useState(0);
  const active = hover || value;
  return (
    <div className="flex items-center gap-1" role="radiogroup" aria-label="Rating">
      {[1, 2, 3, 4, 5].map((n) => (
        <button
          key={n}
          type="button"
          role="radio"
          aria-checked={value === n}
          aria-label={`${n} star${n > 1 ? "s" : ""}`}
          onMouseEnter={() => setHover(n)}
          onMouseLeave={() => setHover(0)}
          onClick={() => onChange(n)}
          style={{ color: n <= active ? GOLD : undefined }}
          className={
            "text-2xl leading-none transition-colors " +
            (n <= active ? "" : "text-neutral-600 hover:text-[#f5c96e]/70")
          }
        >
          ★
        </button>
      ))}
      {/* carries the value for form serialization; required is enforced in onSubmit */}
      <input type="hidden" name={name} value={value || ""} />
    </div>
  );
}
