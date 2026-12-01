import Link from "next/link";
import TeamLogin from "@/components/team-login";

export default function Home() {
  return (
    <main className="flex flex-1 flex-col items-center justify-center gap-8 bg-zinc-50 p-6 font-sans">
      <div className="text-center">
        <p className="text-sm font-medium uppercase tracking-wide text-emerald-700">
          Babak Penyisihan
        </p>
        <h1 className="mt-1 text-3xl font-semibold tracking-tight text-zinc-900">
          Environmental Quiz V
        </h1>
      </div>
      <TeamLogin />
      <Link href="/admin" className="text-xs text-zinc-400 hover:text-zinc-600">
        Masuk panitia
      </Link>
    </main>
  );
}
