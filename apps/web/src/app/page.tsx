import { AudioJobClient } from "../components/audio-job-client";
import { Card } from "@/components/ui/card";

export const dynamic = "force-dynamic";

export default function Page() {
  return (
    <main className="min-w-0 max-w-4xl mx-auto px-4 py-8">
      <Card className="mb-6 p-6">
        <div className="flex flex-col md:flex-row md:justify-between md:items-start gap-4">
          <div>
            <h1 className="text-3xl font-bold mb-2">AudioScratch2</h1>
            <p className="text-muted-foreground">
              Загрузите русское аудио, локально проверьте и получите расшифровку с идентификацией спикеров и краткое резюме.
            </p>
          </div>
          <div className="text-sm text-muted-foreground bg-muted px-3 py-2 rounded-md max-w-xs break-all">
            API: {process.env.NEXT_PUBLIC_API_BASE_URL ?? "http://localhost:8000"}
          </div>
        </div>
      </Card>
      <AudioJobClient apiBaseUrl={process.env.NEXT_PUBLIC_API_BASE_URL ?? "http://localhost:8000"} />
    </main>
  );
}
