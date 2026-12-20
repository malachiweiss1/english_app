import { BottomNav, SideNav } from "@/components/app/nav";
import { SettingsSync } from "@/components/app/settings-sync";
import { DailyPreparer } from "@/components/daily/daily-preparer";

export default function AppLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex min-h-dvh">
      <SideNav />
      <main className="mx-auto w-full max-w-5xl flex-1 px-4 pb-28 pt-4 md:px-8 md:pb-10 md:pt-8">{children}</main>
      <BottomNav />
      <SettingsSync />
      <DailyPreparer />
    </div>
  );
}
