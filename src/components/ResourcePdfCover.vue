<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref } from "vue";
import type { PDFDocumentLoadingTask, RenderTask } from "pdfjs-dist";
import workerUrl from "pdfjs-dist/build/pdf.worker.min.mjs?url";
import { publicResourceUrl } from "@/lib/resources/api";
import { readPdf } from "@/lib/resources/download";
import type { PublicResource } from "@/lib/resources/model";

const props = defineProps<{ resource: PublicResource }>();
const cover = ref<HTMLElement | null>(null);
const canvas = ref<HTMLCanvasElement | null>(null);
const ready = ref(false);
const pages = ref(0);
let observer: IntersectionObserver | undefined;
let request: AbortController | undefined;
let task: PDFDocumentLoadingTask | undefined;
let rendering: RenderTask | undefined;
let disposed = false;
let started = false;

async function loadCover() {
  if (started || disposed) return;
  started = true;
  observer?.disconnect();
  request = new AbortController();
  const activeRequest = request;
  const timeout = window.setTimeout(() => activeRequest.abort(), 30_000);
  try {
    const response = await fetch(publicResourceUrl(props.resource), { signal: activeRequest.signal, credentials: "omit" });
    const blob = await readPdf(response, props.resource.fileSizeBytes);
    if (disposed || activeRequest.signal.aborted) return;
    const { getDocument, GlobalWorkerOptions } = await import("pdfjs-dist");
    if (disposed) return;
    GlobalWorkerOptions.workerSrc = workerUrl;
    const data = new Uint8Array(await blob.arrayBuffer());
    if (disposed) return;
    task = getDocument({ data, useWasm: false });
    const activeTask = task;
    activeTask.onPassword = () => { void activeTask.destroy().catch(() => undefined); };
    const pdf = await activeTask.promise;
    if (disposed) return;
    const firstPage = await pdf.getPage(1);
    if (disposed || !canvas.value) return;
    const natural = firstPage.getViewport({ scale: 1 });
    const viewport = firstPage.getViewport({ scale: Math.min(440 / natural.width, 560 / natural.height) });
    canvas.value.width = Math.ceil(viewport.width);
    canvas.value.height = Math.ceil(viewport.height);
    rendering = firstPage.render({ canvas: canvas.value, viewport });
    await rendering.promise;
    if (disposed) return;
    pages.value = pdf.numPages;
    ready.value = true;
  } catch {
    // A cover is decorative. Keep the labeled document card usable if it fails.
  } finally {
    window.clearTimeout(timeout);
    if (task) void task.destroy().catch(() => undefined);
  }
}

onMounted(() => {
  if (typeof IntersectionObserver === "undefined") { void loadCover(); return; }
  observer = new IntersectionObserver(entries => {
    if (entries.some(entry => entry.isIntersecting)) void loadCover();
  }, { rootMargin: "100px" });
  if (cover.value) observer.observe(cover.value);
});
onBeforeUnmount(() => {
  disposed = true;
  observer?.disconnect();
  request?.abort();
  rendering?.cancel();
  if (task) void task.destroy().catch(() => undefined);
});
</script>

<template>
  <div ref="cover" class="document-cover" aria-hidden="true">
    <div v-if="!ready" class="document-cover-placeholder">
      <svg width="32" height="32" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.25"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" /><path d="M14 2v6h6M8 13h8M8 17h5" /></svg>
      <span>PDF document</span>
      <i></i><i></i><i></i>
    </div>
    <canvas v-show="ready" ref="canvas" />
    <span class="document-page-badge">{{ pages ? `${pages} ${pages === 1 ? 'page' : 'pages'}` : 'PDF' }}</span>
  </div>
</template>

<style scoped>
.document-cover{position:relative;display:flex;align-items:center;justify-content:center;width:100%;height:240px;overflow:hidden;background:#f4e8e2}
canvas{display:block;width:auto;height:auto;max-width:68%;max-height:88%;background:white;box-shadow:0 8px 22px #482d2220;transform:rotate(-4deg) translateY(12px);transition:transform .25s ease}
.document-cover-placeholder{display:flex;flex-direction:column;align-items:flex-start;gap:12px;width:145px;height:186px;padding:22px;background:#fff;box-shadow:0 8px 22px #482d2220;transform:rotate(-4deg) translateY(12px);color:#a72b20}
.document-cover-placeholder span{font-size:.7rem;font-weight:700;color:#554e49}.document-cover-placeholder i{display:block;width:100%;height:2px;background:#d9d2c9}.document-cover-placeholder i:last-child{width:65%}
.document-page-badge{position:absolute;top:14px;right:14px;padding:6px 10px;border:1px solid #e1d9d0;border-radius:5px;background:#fff;color:#554e49;font-size:.72rem;font-weight:600}
@media(hover:hover){.document-cover:hover canvas{transform:rotate(0) translateY(6px)}}
@media(max-width:600px){.document-cover{height:218px}}
@media(prefers-reduced-motion:reduce){canvas{transition:none}}
</style>
