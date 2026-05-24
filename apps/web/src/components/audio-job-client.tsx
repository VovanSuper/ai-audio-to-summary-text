"use client";

import { useEffect, useState } from "react";
import { Upload, FileAudio, Clock, CheckCircle, XCircle, Play, Download, X } from "lucide-react";
import type { AudioJobCreated, AudioJobResult, AudioJobStatus, Summary, TranscriptSegment } from "@audioscratch/shared/src/contracts";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Progress } from "@/components/ui/progress";

type Props = {
  apiBaseUrl: string;
};

type UploadPhase = "idle" | "uploading" | "uploaded" | "polling" | "complete" | "failed" | "cancelled";

async function readJson(response: Response): Promise<unknown> {
  const text = await response.text();
  if (!text) return {};
  try {
    return JSON.parse(text);
  } catch {
    return {};
  }
}

const statusTranslations: Record<string, string> = {
  queued: "В очереди",
  validating: "Проверка",
  normalizing: "Нормализация",
  transcribing: "Расшифровка",
  diarizing: "Идентификация спикеров",
  aligning: "Сопоставление",
  summarizing: "Суммаризация",
  completed: "Завершено",
  rejected: "Отклонено",
  failed: "Ошибка",
  cancelled: "Отменено",
};

function formatSummaryText(summary: Summary): string {
  const lines: string[] = [];
  lines.push(`Название: ${summary.title}`);
  lines.push("");
  lines.push(`Краткое резюме: ${summary.short_summary}`);
  if (summary.key_points.length > 0) {
    lines.push("");
    lines.push("Ключевые моменты:");
    for (const point of summary.key_points) {
      lines.push(`- ${point}`);
    }
  }
  if (summary.decisions.length > 0) {
    lines.push("");
    lines.push("Решения:");
    for (const d of summary.decisions) {
      lines.push(`- ${d}`);
    }
  }
  if (summary.action_items.length > 0) {
    lines.push("");
    lines.push("Действия:");
    for (const item of summary.action_items) {
      const parts = [`- ${item.action}`];
      if (item.owner) parts.push(` (${item.owner})`);
      if (item.due_date) parts.push(` — ${item.due_date}`);
      lines.push(parts.join(""));
    }
  }
  if (summary.open_questions.length > 0) {
    lines.push("");
    lines.push("Открытые вопросы:");
    for (const q of summary.open_questions) {
      lines.push(`- ${q}`);
    }
  }
  if (summary.speaker_notes.length > 0) {
    lines.push("");
    lines.push("Заметки по спикерам:");
    for (const note of summary.speaker_notes) {
      lines.push(`- ${note.speaker}: ${note.note}`);
    }
  }
  if (summary.warnings.length > 0) {
    lines.push("");
    lines.push("Предупреждения:");
    for (const w of summary.warnings) {
      lines.push(`- ${w}`);
    }
  }
  return lines.join("\n");
}

function formatTranscriptText(transcript: TranscriptSegment[]): string {
  return transcript.map((seg) => `${seg.speaker} (${seg.start_seconds.toFixed(1)}с — ${seg.end_seconds.toFixed(1)}с): ${seg.text}`).join("\n\n");
}

function downloadText(content: string, filename: string): void {
  const blob = new Blob([content], { type: "text/plain;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

export function AudioJobClient({ apiBaseUrl }: Props) {
  const [file, setFile] = useState<File | null>(null);
  const [created, setCreated] = useState<AudioJobCreated | null>(null);
  const [status, setStatus] = useState<AudioJobStatus | null>(null);
  const [result, setResult] = useState<AudioJobResult | null>(null);
  const [phase, setPhase] = useState<UploadPhase>("idle");
  const [busy, setBusy] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (created || result || phase !== "idle") return;
    let cancelled = false;

    async function restoreLatestActiveJob() {
      try {
        const response = await fetch(`${apiBaseUrl}/v1/audio-jobs/latest-active`, { cache: "no-store" });
        if (response.status === 404) return;
        const body = (await readJson(response)) as Partial<AudioJobCreated>;
        if (!response.ok || !body.job_id || cancelled) return;
        setCreated(body as AudioJobCreated);
        setPhase("uploaded");
      } catch {
        // The normal upload flow still works if no previous active job can be restored.
      }
    }

    void restoreLatestActiveJob();
    return () => {
      cancelled = true;
    };
  }, [apiBaseUrl, created, result, phase]);

  async function upload() {
    if (!file) return;
    setBusy(true);
    setPhase("uploading");
    setError(null);
    setCancelling(false);
    setCreated(null);
    setResult(null);
    setStatus(null);
    const form = new FormData();
    form.append("file", file);
    try {
      const response = await fetch(`${apiBaseUrl}/v1/audio-jobs`, { method: "POST", body: form });
      const body = (await readJson(response)) as Partial<AudioJobCreated> & { error?: { message?: string } };
      if (!response.ok || !body.job_id) {
        setPhase("failed");
        setError(body.error?.message ?? `Ошибка загрузки: HTTP ${response.status}`);
        return;
      }
      setCreated(body as AudioJobCreated);
      setPhase("uploaded");
    } catch (err) {
      setPhase("failed");
      setError(
        err instanceof Error
          ? `Не удалось подключиться к API ${apiBaseUrl}: ${err.message}`
          : `Не удалось подключиться к API ${apiBaseUrl}`
      );
    } finally {
      setBusy(false);
    }
  }

  useEffect(() => {
    if (!created || result || phase === "cancelled") return;
    const jobId = created.job_id;
    let cancelled = false;
    let timer: number | undefined;

    async function poll() {
      try {
        setPhase("polling");
        const response = await fetch(`${apiBaseUrl}/v1/audio-jobs/${jobId}`, { cache: "no-store" });
        const body = (await readJson(response)) as AudioJobStatus & { error?: { message?: string } };
        if (!response.ok) {
          setPhase("failed");
          setError(body.error?.message ?? "Ошибка получения статуса");
          return;
        }
        if (cancelled) return;
        setStatus(body);
        if (body.status === "completed") {
          const resultResponse = await fetch(`${apiBaseUrl}/v1/audio-jobs/${jobId}/result`, { cache: "no-store" });
          const resultBody = (await readJson(resultResponse)) as AudioJobResult & { error?: { message?: string } };
          if (!resultResponse.ok) {
            setPhase("failed");
            setError(resultBody.error?.message ?? "Ошибка получения результата");
            return;
          }
          setResult(resultBody);
          setPhase("complete");
          return;
        }
        if (body.status === "cancelled") {
          setPhase("cancelled");
          setError(null);
          return;
        }
        if (body.status === "failed" || body.status === "rejected") {
          setPhase("failed");
          setError(body.error ? `${body.error.code}: ${body.error.message}` : `Задача завершена со статусом: ${statusTranslations[body.status] || body.status}`);
          return;
        }
        timer = window.setTimeout(poll, 1200);
      } catch (err) {
        setPhase("failed");
        setError(err instanceof Error ? `Опрос статуса не удался: ${err.message}` : "Опрос статуса не удался");
      }
    }

    void poll();
    return () => {
      cancelled = true;
      if (timer) window.clearTimeout(timer);
    };
  }, [apiBaseUrl, created, result, phase]);

  async function cancelJob() {
    if (!created || cancelling) return;
    setCancelling(true);
    setError(null);
    try {
      const response = await fetch(`${apiBaseUrl}/v1/audio-jobs/${created.job_id}`, { method: "DELETE" });
      const body = (await readJson(response)) as { status?: string; error?: { message?: string } };
      if (!response.ok || body.status !== "cancelled") {
        setError(body.error?.message ?? `Cancel failed: HTTP ${response.status}`);
        return;
      }
      setPhase("cancelled");
      setStatus((current) =>
        current
          ? {
              ...current,
              status: "cancelled",
              progress: {
                ...current.progress,
                stage: "cancelled",
                percent: 100,
                message: "Cancelled by user",
              },
            }
          : current
      );
    } catch (err) {
      setError(err instanceof Error ? `Cancel failed: ${err.message}` : "Cancel failed");
    } finally {
      setCancelling(false);
    }
  }

  function clearSelection() {
    setFile(null);
    setCreated(null);
    setResult(null);
    setStatus(null);
    setPhase("idle");
    setCancelling(false);
    setError(null);
  }

  const canCancel =
    Boolean(created) &&
    !result &&
    phase !== "cancelled" &&
    !["completed", "failed", "rejected", "cancelled"].includes(status?.status ?? "");

  const steps = [
    { label: "Выбрано", active: Boolean(file), value: file?.name ?? "Файл не выбран", icon: FileAudio },
    { label: "Загружено", active: Boolean(created), value: created ? `Задача ${created.job_id.slice(0, 8)}...` : "Ожидание загрузки", icon: Upload },
    {
      label: "В очереди",
      active: Boolean(created) && status?.status !== "failed" && status?.status !== "rejected",
      value: created ? "Задача принята сервером" : "Ожидание",
      icon: Clock
    },
    {
      label: "Обработка",
      active: Boolean(status),
      value: status ? `${statusTranslations[status.status] || status.status}: ${status.progress.message}` : "Ожидание обработки",
      icon: Play
    },
    { label: "Результат", active: Boolean(result), value: result ? "Резюме и расшифровка готовы" : "Ожидание", icon: CheckCircle }
  ];

  return (
    <div className="space-y-6">
      <Card>
        <CardHeader>
          <CardTitle>Загрузка аудио</CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          {!file ? (
            <div className="flex flex-col sm:flex-row gap-3 items-start sm:items-center">
              <input
                type="file"
                accept="audio/mpeg,audio/wav,audio/x-wav,audio/flac,audio/mp4,audio/x-m4a,audio/ogg,audio/webm"
                onChange={(event) => setFile(event.target.files?.[0] ?? null)}
                className="flex h-9 w-full rounded-md border border-input bg-background px-3 py-1 text-sm shadow-sm transition-colors file:border-0 file:bg-transparent file:text-sm file:font-medium file:text-foreground placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-50"
              />
              <Button onClick={upload} disabled={!file || busy}>
                <Upload className="h-4 w-4" />
                {busy ? "Загрузка..." : "Загрузить"}
              </Button>
            </div>
          ) : (
            <div className="flex flex-col sm:flex-row gap-3 items-start sm:items-center">
              <div className="flex items-center gap-3 flex-1 w-full p-3 bg-muted rounded-lg">
                <FileAudio className="h-5 w-5 text-muted-foreground shrink-0" />
                <div className="flex-1 min-w-0">
                  <p className="text-sm font-medium truncate">{file.name}</p>
                  <p className="text-xs text-muted-foreground">{(file.size / 1024 / 1024).toFixed(2)} MiB</p>
                </div>
                <Button variant="ghost" size="icon" className="h-8 w-8 shrink-0" onClick={clearSelection} title="Отменить выбор">
                  <X className="h-4 w-4" />
                </Button>
              </div>
              <Button onClick={upload} disabled={busy} className="shrink-0">
                <Upload className="h-4 w-4" />
                {busy ? "Загрузка..." : "Загрузить"}
              </Button>
            </div>
          )}

          <div className="grid gap-3">
            {steps.map((step) => (
              <div
                key={step.label}
                className={`flex items-center gap-3 ${step.active ? "text-foreground" : "text-muted-foreground"}`}
              >
                <div className={`w-8 h-8 rounded-full flex items-center justify-center ${step.active ? "bg-primary text-primary-foreground" : "bg-muted"}`}>
                  <step.icon className="h-4 w-4" />
                </div>
                <div className="flex-1 leading-tight">
                  <span className="text-sm font-medium">{step.label}</span>
                  <span className="text-sm ml-2 text-muted-foreground">{step.value}</span>
                </div>
                {step.active && <CheckCircle className="h-4 w-4 text-primary shrink-0" />}
              </div>
            ))}
          </div>

          {phase === "uploading" && (
            <p className="text-sm text-muted-foreground">Файл загружается на сервер. Страница остаётся доступной во время загрузки.</p>
          )}
          {created && !result && phase !== "cancelled" && (
            <p className="text-sm text-muted-foreground">Загружено на сервер. ID: {created.job_id}</p>
          )}
          {phase === "cancelled" && (
            <p className="text-sm text-muted-foreground">Job cancelled.</p>
          )}
          {error && (
            <div className="flex items-center gap-2 text-destructive bg-destructive/10 p-3 rounded-lg">
              <XCircle className="h-4 w-4 shrink-0" />
              <p className="text-sm">{error}</p>
            </div>
          )}
        </CardContent>
      </Card>

      {status && status.status !== "completed" && (
        <Card>
          <CardHeader className="flex flex-row items-center justify-between">
            <CardTitle>Статус задачи</CardTitle>
            {canCancel && (
              <Button variant="outline" size="sm" onClick={cancelJob} disabled={cancelling}>
                <X className="h-4 w-4 mr-1" />
                {cancelling ? "Cancelling..." : "Cancel"}
              </Button>
            )}
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
              <div className="p-3 bg-muted rounded-lg">
                <span className="text-sm text-muted-foreground">Статус</span>
                <p className="font-medium">{statusTranslations[status.status] || status.status}</p>
              </div>
              <div className="p-3 bg-muted rounded-lg">
                <span className="text-sm text-muted-foreground">Прогресс</span>
                <p className="font-medium">{status.progress.percent}%</p>
              </div>
              <div className="p-3 bg-muted rounded-lg">
                <span className="text-sm text-muted-foreground">Длительность</span>
                <p className="font-medium">
                  {status.file.duration_seconds ? `${status.file.duration_seconds.toFixed(1)} с` : "ожидает"}
                </p>
              </div>
              <div className="p-3 bg-muted rounded-lg">
                <span className="text-sm text-muted-foreground">Кодек</span>
                <p className="font-medium">{status.file.audio_codec ?? "ожидает"}</p>
              </div>
            </div>
            <Progress value={status.progress.percent} className="h-2" />
            <p className="text-sm text-muted-foreground">{status.progress.message}</p>
            {status.error && (
              <div className="flex items-center gap-2 text-destructive bg-destructive/10 p-3 rounded-lg">
                <XCircle className="h-4 w-4" />
                <p className="text-sm">{status.error.code}: {status.error.message}</p>
              </div>
            )}
          </CardContent>
        </Card>
      )}

      {result && (
        <>
          <Card>
            <CardHeader className="flex flex-row items-center justify-between">
              <CardTitle>{result.summary.title}</CardTitle>
              <Button variant="outline" size="sm" onClick={() => downloadText(formatSummaryText(result.summary), "Резюме.txt")}>
                <Download className="h-4 w-4 mr-1" /> Скачать
              </Button>
            </CardHeader>
            <CardContent className="space-y-4">
              <p className="text-muted-foreground">{result.summary.short_summary}</p>
              {result.summary.key_points.length > 0 && (
                <div>
                  <h4 className="font-medium mb-2">Ключевые моменты:</h4>
                  <ul className="list-disc list-inside space-y-1 text-muted-foreground">
                    {result.summary.key_points.map((point, index) => (
                      <li key={index}>{point}</li>
                    ))}
                  </ul>
                </div>
              )}
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="flex flex-row items-center justify-between">
              <CardTitle>Расшифровка</CardTitle>
              <Button variant="outline" size="sm" onClick={() => downloadText(formatTranscriptText(result.transcript), "Расшифровка.txt")}>
                <Download className="h-4 w-4 mr-1" /> Скачать
              </Button>
            </CardHeader>
            <CardContent className="space-y-4">
              {result.transcript.map((segment, index) => (
                <div key={index} className="border-b pb-4 last:border-0">
                  <div className="flex items-center gap-2 text-sm text-muted-foreground mb-1">
                    <strong className="text-foreground">{segment.speaker}</strong>
                    <span>{segment.start_seconds.toFixed(1)}с - {segment.end_seconds.toFixed(1)}с</span>
                  </div>
                  <p>{segment.text}</p>
                </div>
              ))}
            </CardContent>
          </Card>
        </>
      )}
    </div>
  );
}
