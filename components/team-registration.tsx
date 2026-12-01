"use client";

import { useState } from "react";
import { useAuth } from "@/components/auth-provider";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { api } from "@/lib/api-client";

const MEMBER_FIELDS = [
  { label: "Ketua tim", optional: false },
  { label: "Anggota", optional: true },
  { label: "Anggota", optional: true },
];

const field = "h-11 bg-white text-base sm:h-10 sm:text-sm";

export default function TeamRegistration({
  email,
  onRegistered,
}: {
  email: string;
  onRegistered: () => void;
}) {
  const { user } = useAuth();
  const [name, setName] = useState("");
  const [institution, setInstitution] = useState("");
  const [members, setMembers] = useState(["", "", ""]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const res = await api<{ refresh: boolean }>("/api/teams", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name, institution, members }),
      });
      if (res.refresh) await user?.getIdToken(true);
      onRegistered();
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} className="flex flex-col gap-4">
      <p className="text-sm leading-relaxed text-muted-foreground">
        Masuk sebagai <span className="font-semibold text-gambut">{email}</span>. Satu akun Google
        mewakili satu tim.
      </p>

      <div className="flex flex-col gap-1.5">
        <Label htmlFor="team-name">Nama tim</Label>
        <Input
          id="team-name"
          className={field}
          required
          maxLength={80}
          autoComplete="off"
          value={name}
          onChange={(e) => setName(e.target.value)}
        />
      </div>
      <div className="flex flex-col gap-1.5">
        <Label htmlFor="institution">Asal institusi</Label>
        <Input
          id="institution"
          className={field}
          required
          maxLength={120}
          autoComplete="organization"
          placeholder="Contoh: Universitas Trisakti"
          value={institution}
          onChange={(e) => setInstitution(e.target.value)}
        />
      </div>

      <fieldset className="flex flex-col gap-3">
        <legend className="mb-1.5 text-sm font-medium text-gambut">Anggota tim</legend>
        {MEMBER_FIELDS.map(({ label, optional }, i) => (
          <div key={i} className="flex flex-col gap-1.5">
            <Label htmlFor={`member-${i}`} className="text-xs font-normal text-muted-foreground">
              {label}
              {optional && " (opsional)"}
            </Label>
            <Input
              id={`member-${i}`}
              className={field}
              required={!optional}
              maxLength={80}
              autoComplete="off"
              value={members[i]}
              onChange={(e) => setMembers(members.map((m, j) => (j === i ? e.target.value : m)))}
            />
          </div>
        ))}
      </fieldset>

      <p className="text-xs leading-relaxed text-muted-foreground">
        Periksa kembali sebelum menyimpan. Data tim terkunci setelah Tahap 1 dimulai.
      </p>
      <Button type="submit" size="lg" className="h-11 text-base" disabled={busy}>
        {busy ? "Menyimpan…" : "Simpan dan lanjut"}
      </Button>
      {error && (
        <p role="alert" className="rounded-lg bg-urgent/8 px-3.5 py-3 text-sm text-urgent">
          {error}
        </p>
      )}
    </form>
  );
}
