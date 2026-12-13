"use client";

import { useEffect } from "react";
import { useTheme } from "next-themes";
import { useSettings } from "@/lib/data/hooks";
import { useT } from "@/lib/i18n/context";

/** Applies the user's stored language and theme (synced across devices). */
export function SettingsSync() {
  const { data } = useSettings();
  const { locale, setLocale } = useT();
  const { theme, setTheme } = useTheme();
  useEffect(() => {
    if (!data) return;
    if (data.ui_language !== locale) setLocale(data.ui_language as "en" | "he");
    if (data.theme !== theme) setTheme(data.theme);
    // Only react to server data changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data]);
  return null;
}
