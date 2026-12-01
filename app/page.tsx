import StageTimeline from "@/components/stage-timeline";
import TeamLogin from "@/components/team-login";
import { QUIZ } from "@/lib/config";
import { formatWibDate, formatWibDeadline } from "@/lib/format";

const RULES = [
  "Waktu berjalan sejak tombol Mulai ditekan dan tidak dapat dijeda, termasuk saat aplikasi ditutup.",
  "Tekan Kirim sebelum waktu habis. Jawaban yang belum dikirim tidak tersimpan.",
  "Setelah lanjut ke Tahap 2, jawaban Tahap 1 tidak dapat diubah.",
  "Setiap tim mengerjakan satu kali dari satu perangkat. Jawaban yang terkirim bersifat final.",
];

export default function Home() {
  return (
    <main className="mx-auto grid w-full max-w-6xl flex-1 grid-cols-1 content-start gap-10 px-5 py-10 sm:px-8 sm:py-16 lg:grid-cols-[minmax(0,1fr)_24rem] lg:content-center lg:gap-x-16 lg:gap-y-12 lg:py-20">
      <header className="lg:col-start-1">
        <h1 className="text-5xl leading-[0.98] font-extrabold tracking-tight text-balance text-gambut sm:text-7xl">
          Environmental Quiz V
        </h1>
        <p className="mt-6 max-w-xl text-base leading-relaxed text-muted-foreground sm:text-lg">
          Babak penyisihan dibuka {formatWibDate(QUIZ.opensAt.getTime())} dan ditutup{" "}
          {formatWibDeadline(QUIZ.closesAt.getTime())}. Tim dapat mulai kapan saja dalam rentang
          itu.
        </p>
      </header>

      <section className="lg:col-start-2 lg:row-span-2 lg:row-start-1 lg:self-start" aria-label="Masuk">
        <TeamLogin />
      </section>

      <section className="flex flex-col gap-10 lg:col-start-1" aria-label="Cara kerja kuis">
        <StageTimeline
          stage1Sec={QUIZ.stages[1].durationSec}
          stage2Sec={QUIZ.stages[2].durationSec}
          breakSec={QUIZ.stage2StartCapSec}
          animate
        />
        <ul className="grid max-w-2xl gap-3 text-sm leading-relaxed text-gambut/85 sm:text-base">
          {RULES.map((rule) => (
            <li key={rule} className="border-l-2 border-lumut pl-4">
              {rule}
            </li>
          ))}
        </ul>
      </section>
    </main>
  );
}
