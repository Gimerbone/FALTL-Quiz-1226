"use client";

import { useState } from "react";
import { useAuth } from "@/components/auth-provider";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { api } from "@/lib/api-client";

const MEMBER_FIELDS = ["Nama ketua tim", "Nama anggota 2", "Nama anggota 3"];

export default function TeamRegistration({ onRegistered }: { onRegistered: () => void }) {
  const { user, signOut } = useAuth();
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
    <Card className="w-full max-w-md">
      <CardHeader>
        <CardTitle>Pendaftaran tim</CardTitle>
        <CardDescription>
          Masuk sebagai {user?.email}. Satu akun Google untuk satu tim; akun ini yang dipakai untuk
          mengerjakan kuis.
        </CardDescription>
      </CardHeader>
      <CardContent>
        <form onSubmit={submit} className="flex flex-col gap-4">
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="team-name">Nama tim</Label>
            <Input
              id="team-name"
              required
              maxLength={80}
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
          </div>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="institution">Asal institusi</Label>
            <Input
              id="institution"
              required
              maxLength={120}
              placeholder="Contoh: Universitas Trisakti"
              value={institution}
              onChange={(e) => setInstitution(e.target.value)}
            />
          </div>
          {MEMBER_FIELDS.map((label, i) => (
            <div key={label} className="flex flex-col gap-1.5">
              <Label htmlFor={`member-${i}`}>
                {label}
                {i > 0 && <span className="font-normal text-muted-foreground"> (opsional)</span>}
              </Label>
              <Input
                id={`member-${i}`}
                required={i === 0}
                maxLength={80}
                value={members[i]}
                onChange={(e) => setMembers(members.map((m, j) => (j === i ? e.target.value : m)))}
              />
            </div>
          ))}
          <p className="text-xs text-muted-foreground">
            Pastikan data sudah benar. Data tim tidak dapat diubah setelah Tahap 1 dimulai.
          </p>
          <Button type="submit" size="lg" disabled={busy}>
            {busy ? "Menyimpan…" : "Daftarkan tim"}
          </Button>
          {error && <p className="rounded-lg bg-red-50 p-3 text-sm text-red-700">{error}</p>}
          <Button type="button" variant="ghost" onClick={() => signOut()}>
            Gunakan akun Google lain
          </Button>
        </form>
      </CardContent>
    </Card>
  );
}
