import React, { useEffect, useState } from "react";
import { Clock3 } from "lucide-react";
import { getCachedLicense, LicenseCache } from "../services/licenseClient";
import { useLang } from "../contexts/LanguageContext";

const DAY_MS = 24 * 60 * 60 * 1000;

export const LicenseExpiryBadge: React.FC = () => {
  const { lang, t } = useLang();
  const [license, setLicense] = useState<LicenseCache | null>(() => getCachedLicense());
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    const refresh = () => {
      setLicense(getCachedLicense());
      setNow(Date.now());
    };
    const timer = window.setInterval(() => setNow(Date.now()), 60_000);
    window.addEventListener("storage", refresh);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("storage", refresh);
    };
  }, []);

  if (!license) return null;

  const expiry = Date.parse(license.expiresAt);
  if (!Number.isFinite(expiry)) return null;

  const daysLeft = Math.max(0, Math.ceil((expiry - now) / DAY_MS));
  const expiryDate = new Date(expiry).toLocaleDateString(lang === "ar" ? "ar-EG" : "en-US", {
    day: "numeric",
    month: "short",
    year: "numeric",
  });
  const colors = daysLeft <= 1
    ? { bg: "#fef2f2", border: "#fecaca", text: "#b91c1c" }
    : daysLeft <= 3
      ? { bg: "#fffbeb", border: "#fde68a", text: "#a16207" }
      : { bg: "#ecfdf5", border: "#a7f3d0", text: "#047857" };
  const description = `${t.licenseDaysRemaining(daysLeft)} · ${t.licenseExpiryDate(expiryDate)}`;

  return (
    <div
      className="flex shrink-0 items-center gap-1.5 rounded-xl border px-2.5 py-2 text-xs font-semibold"
      style={{ background: colors.bg, borderColor: colors.border, color: colors.text }}
      title={description}
      aria-label={description}
    >
      <Clock3 className="h-3.5 w-3.5 shrink-0" />
      <span className="hidden md:inline">{t.licenseDaysRemaining(daysLeft)}</span>
      <span className="md:hidden">{t.licenseDaysLeftShort(daysLeft)}</span>
      <span className="hidden xl:inline text-[10px] font-normal opacity-75">· {expiryDate}</span>
    </div>
  );
};
