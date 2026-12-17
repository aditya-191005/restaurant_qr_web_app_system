import { StaffLoginCard } from "@/components/auth/staff-login-card";
import { AmbientBackground } from "@/components/ui/ambient-background";
import { ThemeToggle } from "@/components/ui/theme-toggle";

export default function StaffLoginPage() {
  return (
    <div className="relative flex min-h-dvh w-full items-center justify-center overflow-x-clip px-4 py-16 sm:px-6 lg:px-8">
      <AmbientBackground />

      <div className="fixed right-4 top-4 z-20 sm:right-6 sm:top-6">
        <ThemeToggle />
      </div>

      <main className="relative z-10 flex w-full items-center justify-center">
        <StaffLoginCard />
      </main>
    </div>
  );
}
