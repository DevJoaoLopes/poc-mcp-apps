import Link from "next/link";

export default function Home() {
  return (
    <main className="mx-auto flex min-h-screen max-w-3xl items-center px-6">
      <div className="space-y-4 rounded-lg border bg-card p-8">
        <h1 className="text-2xl font-semibold">PoC MCP Apps: Noticia de Fato</h1>
        <p className="text-muted-foreground">Abra o ambiente de teste local para simular host + widget.</p>
        <Link className="inline-flex rounded-md bg-primary px-4 py-2 text-primary-foreground" href="/devhost">
          Ir para /devhost
        </Link>
      </div>
    </main>
  );
}
