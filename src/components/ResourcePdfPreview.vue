<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from "vue";
import type { PDFDocumentLoadingTask, PDFDocumentProxy, RenderTask } from "pdfjs-dist";
import workerUrl from "pdfjs-dist/build/pdf.worker.min.mjs?url";
import { publicResourceUrl } from "@/lib/resources/api";
import { readPdf, savePdf } from "@/lib/resources/download";
import { formatFileSize, type PublicResource } from "@/lib/resources/model";

const props = defineProps<{ resource: PublicResource; resources?: readonly PublicResource[] }>();
const emit = defineEmits<{ close: []; select: [resource: PublicResource] }>();
const documents = computed(() => props.resources?.length ? props.resources : [props.resource]);
const documentIndex = computed(() => documents.value.findIndex(item => item.id === props.resource.id));
const documentPicker = ref<HTMLDivElement | null>(null);
const documentPickerButton = ref<HTMLButtonElement | null>(null);
const documentsOpen = ref(false);
const dialog = ref<HTMLDialogElement | null>(null);
const fullscreenTarget = ref<HTMLDivElement | null>(null);
const fullscreenButton = ref<HTMLButtonElement | null>(null);
const isFullscreen = ref(false);
const fullscreenBusy = ref(false);
const expandedInWindow = ref(false);
const viewport = ref<HTMLDivElement | null>(null);
const canvas = ref<HTMLCanvasElement | null>(null);
const pageNumber = ref(1);
const pageCount = ref(0);
const zoom = ref(1);
const viewportWidth = ref(0);
const loading = ref(true);
const rendering = ref(false);
const error = ref("");
const notice = ref("");
const canDownload = ref(false);
let pdf: PDFDocumentProxy | undefined;
let loadingTask: PDFDocumentLoadingTask | undefined;
let renderTask: RenderTask | undefined;
let request: AbortController | undefined;
let resizeObserver: ResizeObserver | undefined;
let validatedPdf: Blob | undefined;
let generation = 0;
let renderGeneration = 0;
let previousOverflow = "";
let previousFocus: HTMLElement | null = null;
let disposed = false;

async function loadPreview() {
  const current = ++generation;
  const resource = props.resource;
  ++renderGeneration;
  request?.abort();
  renderTask?.cancel();
  if (loadingTask) void loadingTask.destroy().catch(() => undefined);
  loadingTask = undefined;
  pdf = undefined;
  validatedPdf = undefined;
  canDownload.value = false;
  pageCount.value = 0;
  pageNumber.value = 1;
  zoom.value = 1;
  rendering.value = false;
  loading.value = true;
  error.value = "";
  notice.value = "";
  if (viewport.value) { viewport.value.scrollTop = 0; viewport.value.scrollLeft = 0; }
  request = new AbortController();
  const activeRequest = request;
  const timeout = window.setTimeout(() => activeRequest.abort(), 30_000);
  try {
    // Fetch and validate bytes without saving a file. Download remains an explicit action.
    const response = await fetch(publicResourceUrl(resource), { signal: activeRequest.signal, credentials: "omit" });
    const blob = await readPdf(response, resource.fileSizeBytes);
    if (disposed || current !== generation || activeRequest.signal.aborted) return;
    validatedPdf = blob;
    canDownload.value = true;
    const { getDocument, GlobalWorkerOptions } = await import("pdfjs-dist");
    if (disposed || current !== generation) return;
    GlobalWorkerOptions.workerSrc = workerUrl;
    const data = new Uint8Array(await blob.arrayBuffer());
    if (disposed || current !== generation) return;
    loadingTask = getDocument({ data, useWasm: false });
    // Official public forms should be readable without asking for a document password.
    const activeTask = loadingTask;
    activeTask.onPassword = () => { void activeTask.destroy().catch(() => undefined); };
    const loadedPdf = await activeTask.promise;
    if (disposed || current !== generation) return;
    pdf = loadedPdf;
    pageCount.value = loadedPdf.numPages;
    loading.value = false;
    await nextTick();
    await renderPage();
  } catch {
    if (!disposed && current === generation) {
      error.value = "This PDF couldn’t be previewed. Please try again. You can also download the original if it is available.";
    }
  } finally {
    window.clearTimeout(timeout);
    if (!disposed && current === generation) loading.value = false;
  }
}

async function renderPage() {
  if (!pdf || !canvas.value || !viewport.value || disposed || loading.value) return;
  const current = ++renderGeneration;
  const document = pdf;
  const oldRender = renderTask;
  oldRender?.cancel();
  rendering.value = true;
  error.value = "";
  try {
    if (oldRender) await oldRender.promise.catch(() => undefined);
    const page = await document.getPage(pageNumber.value);
    if (disposed || current !== renderGeneration || document !== pdf || !canvas.value || !viewport.value) return;
    const natural = page.getViewport({ scale: 1 });
    const available = Math.max(1, viewport.value.clientWidth - 32);
    const fit = isFullscreen.value
      ? Math.min(available / natural.width, Math.max(1, viewport.value.clientHeight - 32) / natural.height)
      : available / natural.width;
    const scaled = page.getViewport({ scale: fit * zoom.value });
    const pixelRatio = Math.min(window.devicePixelRatio || 1, 2);
    const surface = canvas.value;
    surface.width = Math.ceil(scaled.width * pixelRatio);
    surface.height = Math.ceil(scaled.height * pixelRatio);
    surface.style.width = `${scaled.width}px`;
    surface.style.height = `${scaled.height}px`;
    renderTask = page.render({ canvas: surface, viewport: scaled, transform: [pixelRatio, 0, 0, pixelRatio, 0, 0] });
    await renderTask.promise;
  } catch {
    if (!disposed && current === renderGeneration && document === pdf) error.value = "This page couldn’t be displayed. Try opening the preview again or download the original PDF.";
  } finally {
    if (!disposed && current === renderGeneration) rendering.value = false;
  }
}

function download() {
  if (!validatedPdf) return;
  savePdf(validatedPdf, props.resource);
  notice.value = "Download started. Check your browser’s downloads.";
}

function syncFullscreen() {
  isFullscreen.value = (!!fullscreenTarget.value && document.fullscreenElement === fullscreenTarget.value) || expandedInWindow.value;
}
async function exitFullscreen() {
  if (document.fullscreenElement === fullscreenTarget.value) await document.exitFullscreen();
  expandedInWindow.value = false;
  syncFullscreen();
}
async function toggleFullscreen() {
  if (!fullscreenTarget.value || fullscreenBusy.value) return;
  fullscreenBusy.value = true;
  documentsOpen.value = false;
  try {
    if (isFullscreen.value) {
      await exitFullscreen();
    } else {
      try {
        if (!fullscreenTarget.value.requestFullscreen) throw new Error("Fullscreen is unavailable.");
        await fullscreenTarget.value.requestFullscreen();
        syncFullscreen();
      } catch {
        // Mobile browsers without the Fullscreen API can still expand the viewer.
        expandedInWindow.value = true;
        syncFullscreen();
      }
    }
  } catch {
    notice.value = "Use Escape or your browser’s fullscreen control to exit fullscreen.";
  } finally {
    fullscreenBusy.value = false;
  }
}
async function close() {
  await exitFullscreen().catch(() => undefined);
  dialog.value?.close();
}
function cancelPreview() {
  if (isFullscreen.value) void exitFullscreen().catch(() => undefined);
  else void close();
}
async function toggleDocumentPicker() {
  documentsOpen.value = !documentsOpen.value;
  if (documentsOpen.value) {
    await nextTick();
    documentPicker.value?.querySelector<HTMLButtonElement>('[aria-pressed="true"]')?.focus();
  }
}
function closeDocumentPicker() {
  if (!documentsOpen.value) return;
  documentsOpen.value = false;
  documentPickerButton.value?.focus({ preventScroll: true });
}
function dismissDocumentPicker(event: MouseEvent) {
  if (event.target instanceof Element && !event.target.closest(".pdf-document-switcher")) documentsOpen.value = false;
}
function selectDocument(resource: PublicResource | undefined) {
  closeDocumentPicker();
  if (resource && resource.id !== props.resource.id) emit("select", resource);
}
function afterClose() {
  document.body.style.overflow = previousOverflow;
  previousFocus?.focus({ preventScroll: true });
  emit("close");
}

watch([pageNumber, zoom, viewportWidth, isFullscreen], () => { void nextTick(() => renderPage()); });
watch(() => props.resource, () => {
  documentsOpen.value = false;
  void loadPreview();
}, { flush: "sync" });
onMounted(() => {
  previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  previousOverflow = document.body.style.overflow;
  dialog.value?.showModal();
  document.body.style.overflow = "hidden";
  document.addEventListener("fullscreenchange", syncFullscreen);
  resizeObserver = new ResizeObserver(() => { viewportWidth.value = viewport.value?.clientWidth ?? 0; });
  if (viewport.value) resizeObserver.observe(viewport.value);
  void loadPreview();
});
onBeforeUnmount(() => {
  disposed = true;
  ++generation;
  ++renderGeneration;
  request?.abort();
  renderTask?.cancel();
  resizeObserver?.disconnect();
  document.removeEventListener("fullscreenchange", syncFullscreen);
  if (document.fullscreenElement === fullscreenTarget.value) void document.exitFullscreen().catch(() => undefined);
  if (loadingTask) void loadingTask.destroy().catch(() => undefined);
  validatedPdf = undefined;
  document.body.style.overflow = previousOverflow;
});
</script>

<template>
  <Teleport to="body">
    <dialog ref="dialog" class="pdf-preview" :class="{ 'pdf-expanded': isFullscreen }" aria-labelledby="pdf-preview-title" aria-describedby="pdf-preview-description" @cancel.prevent="cancelPreview" @close="afterClose" @click="dismissDocumentPicker">
      <div ref="fullscreenTarget" class="pdf-fullscreen-shell">
      <header class="pdf-header">
        <div class="pdf-heading">
          <p class="pdf-eyebrow">Document preview</p>
          <h2 id="pdf-preview-title">{{ resource.title }}</h2>
          <p id="pdf-preview-description">{{ resource.category }} · PDF · {{ formatFileSize(resource.fileSizeBytes) }}</p>
        </div>
        <button class="pdf-close" type="button" aria-label="Close PDF preview" autofocus @click="close">✕</button>
      </header>
      <div class="pdf-toolbar" role="group" aria-label="PDF controls">
        <div class="pdf-paging">
          <button type="button" :disabled="!pageCount || pageNumber <= 1 || loading" aria-label="Previous page" @click="pageNumber--">Previous page</button>
          <span class="pdf-page-count" role="status">Page {{ pageCount ? pageNumber : '–' }} of {{ pageCount || '–' }}</span>
          <button type="button" :disabled="!pageCount || pageNumber >= pageCount || loading" aria-label="Next page" @click="pageNumber++">Next page</button>
        </div>
        <div v-if="documents.length > 1" class="pdf-document-switcher" @keydown.esc.stop.prevent="closeDocumentPicker">
          <button ref="documentPickerButton" class="pdf-files-button" type="button" aria-label="Other documents" aria-controls="pdf-document-picker" :aria-expanded="documentsOpen" @click="toggleDocumentPicker">
            <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" aria-hidden="true"><path d="M3 7V5a2 2 0 0 1 2-2h5l2 3h7a2 2 0 0 1 2 2v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2Z" /></svg>
            Files
          </button>
          <div v-if="documentsOpen" id="pdf-document-picker" ref="documentPicker" class="pdf-document-picker" role="group" aria-label="Choose a document">
            <p>Switch document</p>
            <button v-for="item in documents" :key="item.id" type="button" :aria-pressed="item.id === resource.id" @click="selectDocument(item)">
              <span class="pdf-picker-title">{{ item.title }}</span>
              <span class="pdf-picker-meta">PDF · {{ formatFileSize(item.fileSizeBytes) }}</span>
            </button>
          </div>
        </div>
        <label class="pdf-zoom"><span class="pdf-zoom-label">Zoom</span>
          <select v-model.number="zoom" :disabled="!pageCount || loading">
            <option :value="1">Fit width</option>
            <option :value="1.25">125%</option>
            <option :value="1.5">150%</option>
            <option :value="2">200%</option>
          </select>
        </label>
        <button class="pdf-download" type="button" :disabled="!canDownload" @click="download">Download PDF</button>
      </div>
      <div class="pdf-preview-stage">
        <div ref="viewport" class="pdf-viewport" :aria-busy="loading || rendering" tabindex="0" aria-label="PDF page, scroll to read">
        <p v-if="loading" class="pdf-message" role="status">Opening document preview…</p>
        <div v-else-if="error" class="pdf-message pdf-error" role="alert">
          <p>{{ error }}</p>
          <button type="button" @click="loadPreview">Try preview again</button>
        </div>
        <canvas v-show="!loading && !error" ref="canvas" :class="{ 'pdf-rendering': rendering }" role="img" :aria-label="`${resource.title}, page ${pageNumber} of ${pageCount}`">PDF page preview. Download the PDF to read it with your preferred PDF reader.</canvas>
        </div>
        <button ref="fullscreenButton" class="pdf-fullscreen-toggle" type="button" :aria-label="isFullscreen ? 'Exit fullscreen' : 'View PDF fullscreen'" :title="isFullscreen ? 'Exit fullscreen' : 'View fullscreen'" :aria-pressed="isFullscreen" :disabled="loading || !!error || fullscreenBusy" @click="toggleFullscreen">
          <svg width="21" height="21" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <path v-if="!isFullscreen" d="M8 3H3v5m13-5h5v5M3 16v5h5m13-5v5h-5" />
            <path v-else d="M3 8h5V3m13 5h-5V3M8 21v-5H3m13 5v-5h5" />
          </svg>
        </button>
      </div>
      <footer class="pdf-footer">
        <nav v-if="documents.length > 1" class="pdf-document-navigation" aria-label="Document navigation">
          <button type="button" aria-label="Previous document" :disabled="documentIndex <= 0" @click="selectDocument(documents[documentIndex - 1])">Previous file</button>
          <span role="status" :aria-label="`Document ${documentIndex + 1} of ${documents.length}`">{{ documentIndex + 1 }} / {{ documents.length }}</span>
          <button type="button" aria-label="Next document" :disabled="documentIndex < 0 || documentIndex >= documents.length - 1" @click="selectDocument(documents[documentIndex + 1])">Next file</button>
        </nav>
        <p role="status" aria-live="polite">{{ notice || 'Preview only. The file is saved when you choose Download PDF.' }}</p>
      </footer>
      </div>
    </dialog>
  </Teleport>
</template>

<style scoped>
.pdf-preview{box-sizing:border-box;position:fixed;inset:0;margin:auto;padding:0;width:calc(100% - 2rem);max-width:1100px;height:calc(100dvh - 2rem);max-height:900px;border:1px solid #d9d4ce;border-radius:12px;background:#fff;color:#292421;box-shadow:0 24px 90px #210d0b50;font-family:"Libre Franklin",sans-serif;overflow:hidden}
.pdf-preview[open]{display:flex;flex-direction:column}
.pdf-preview.pdf-expanded{width:100vw;height:100dvh;max-width:none;max-height:none;border:0;border-radius:0}
.pdf-preview.pdf-expanded .pdf-header,.pdf-preview.pdf-expanded .pdf-toolbar,.pdf-preview.pdf-expanded .pdf-footer{display:none}
.pdf-fullscreen-shell{display:flex;flex-direction:column;flex:1;min-height:0;width:100%;background:#fff}
.pdf-fullscreen-shell:fullscreen{width:100vw;height:100dvh;max-width:none;max-height:none;background:#fff}
.pdf-preview::backdrop{background:rgb(30 16 13 / 55%);backdrop-filter:blur(3px)}
.pdf-header{display:flex;align-items:flex-start;gap:1rem;padding:1.2rem 1.4rem;border-bottom:1px solid #dedbd5;flex:none}
.pdf-heading{min-width:0;flex:1}.pdf-eyebrow{margin:0 0 .4rem;color:#a72b20;font-size:.72rem;font-weight:800;letter-spacing:.1em;text-transform:uppercase}
.pdf-heading h2{margin:0 0 .4rem;font-family:"DM Serif Text",Georgia,serif;font-weight:400;font-size:clamp(1.25rem,3vw,1.7rem);line-height:1.2;overflow-wrap:anywhere}
#pdf-preview-description{margin:0;color:#554e49;font-size:.8rem;line-height:1.5}
.pdf-close{flex:none;width:44px;height:44px;padding:0;border:1px solid #dedbd5;border-radius:50%;background:#fff;color:#554e49;font-size:1.2rem;cursor:pointer}
.pdf-toolbar{position:relative;z-index:1;display:flex;flex-wrap:wrap;align-items:center;gap:.7rem;padding:.8rem 1.4rem;background:#fbfaf8;border-bottom:1px solid #dedbd5;flex:none}
.pdf-document-switcher{position:relative;flex:none}
.pdf-toolbar .pdf-files-button{display:inline-flex;align-items:center;gap:.4rem;padding-inline:.6rem}
.pdf-document-picker{position:absolute;top:calc(100% + 8px);left:0;width:min(330px,calc(100vw - 32px));max-height:260px;overflow:auto;padding:8px;border:1px solid #d9d0c5;border-radius:8px;background:#fff;box-shadow:0 10px 32px #29242130}
.pdf-document-picker>p{margin:3px 7px 6px;font-size:.72rem;color:#655b55;font-weight:600}
.pdf-toolbar .pdf-document-picker button{display:flex;flex-direction:column;gap:.3rem;width:100%;padding:.65rem .7rem;border:0;background:#fff;text-align:left}
.pdf-toolbar .pdf-document-picker button[aria-pressed=true]{background:#f8eae6;color:#861e15}
.pdf-picker-title{font-size:.8rem;line-height:1.4;overflow-wrap:anywhere}.pdf-picker-meta{font-size:.7rem;color:#655b55}
.pdf-paging{display:flex;align-items:center;gap:.6rem}.pdf-page-count{white-space:nowrap;font-size:.82rem;font-weight:600;min-width:6rem;text-align:center}
.pdf-toolbar button,.pdf-toolbar select,.pdf-message button{min-height:44px;border:1px solid #8a7c72;border-radius:4px;background:#fff;color:#443733;padding:.55rem .7rem;font:inherit;font-size:.85rem;font-weight:600;cursor:pointer}
.pdf-zoom{display:flex;align-items:center;gap:.5rem;font-size:.82rem;font-weight:600}
.pdf-toolbar .pdf-download{margin-left:auto;border-color:#a72b20;background:#a72b20;color:#fff;font-weight:800;padding-inline:1rem}
button:disabled,select:disabled{opacity:.5;cursor:default}button:not(:disabled):hover{filter:brightness(.93)}
button:focus-visible,select:focus-visible,.pdf-viewport:focus-visible{outline:2px solid #a72b20;outline-offset:2px}
.pdf-preview-stage{position:relative;display:flex;flex:1;min-height:0;min-width:0}
.pdf-viewport{flex:1;min-height:0;min-width:0;overflow:auto;overscroll-behavior:contain;background:#e8e6e3;padding:16px;position:relative}
.pdf-fullscreen-toggle{position:absolute;right:26px;bottom:14px;z-index:1;display:grid;place-items:center;width:44px;height:44px;padding:0;border:1px solid #b4a79a;border-radius:7px;background:#fff;color:#861e15;box-shadow:0 3px 12px #29242126;cursor:pointer}
canvas{display:block;max-width:none;margin:0 auto;background:#fff;box-shadow:0 2px 10px #29242120}.pdf-rendering{opacity:.45}
.pdf-message{max-width:35rem;margin:2rem auto;color:#443733;text-align:center;line-height:1.7}.pdf-error{padding:1rem;background:white;border:1px solid #c9bdb2;border-radius:6px}
.pdf-footer{flex:none;padding:.65rem 1.4rem;border-top:1px solid #dedbd5;background:#fff}.pdf-footer p{margin:0;color:#554e49;font-size:.75rem;line-height:1.5}
.pdf-document-navigation{display:flex;align-items:center;justify-content:space-between;gap:.7rem;margin-bottom:.65rem}
.pdf-document-navigation button{min-height:44px;padding:.55rem .8rem;border:1px solid #8a7c72;border-radius:4px;background:#fff;color:#443733;font:inherit;font-size:.82rem;font-weight:600;cursor:pointer}
.pdf-document-navigation span{font-size:.8rem;color:#554e49;white-space:nowrap}
@media(max-width:600px){.pdf-preview{width:100%;height:100dvh;max-height:none;max-width:none;border:0;border-radius:0}.pdf-header{padding:1rem;gap:.5rem}.pdf-toolbar{padding:.65rem 1rem;gap:.55rem}.pdf-paging{width:100%;justify-content:space-between;gap:.4rem}.pdf-paging button{flex:1}.pdf-zoom{flex:1}.pdf-zoom-label{position:absolute;width:1px;height:1px;margin:-1px;overflow:hidden;clip-path:inset(50%);white-space:nowrap}.pdf-toolbar .pdf-download{margin-left:0;padding-inline:.75rem}.pdf-footer{padding:.65rem 1rem}}
</style>
