import AuthStatus from "@/components/auth-status";

export default function Home() {
  return (
    <main className="flex flex-1 flex-col items-center justify-center gap-8 p-8 font-sans">
      <h1 className="text-3xl font-semibold tracking-tight">TR Quiz</h1>
      <AuthStatus />
    </main>
  );
}
