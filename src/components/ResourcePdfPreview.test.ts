// @vitest-environment jsdom
import { Blob as NodeBlob } from "node:buffer";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { flushPromises, mount, type VueWrapper } from "@vue/test-utils";
import ResourcePdfPreview from "./ResourcePdfPreview.vue";

const { savePdf, readPdf, getDocument, getPage, render, destroy } = vi.hoisted(() => ({
  savePdf: vi.fn(), readPdf: vi.fn(), getDocument: vi.fn(), getPage: vi.fn(), render: vi.fn(), destroy: vi.fn(),
}));
vi.mock("@/lib/resources/api", () => ({ publicResourceUrl: () => "https://example.com/form.pdf" }));
vi.mock("@/lib/resources/download", () => ({ readPdf, savePdf }));
vi.mock("pdfjs-dist", () => ({ getDocument, GlobalWorkerOptions: { workerSrc: "" } }));

const resource = { id: "1", title: "School application form", category: "Admission Forms", fileSizeBytes: 13, storagePath: "form.pdf" };
const transfer = { ...resource, id: "2", title: "Scholar transfer form", storagePath: "transfer.pdf" };
let wrapper: VueWrapper;
let fetchPdf: ReturnType<typeof vi.fn>;
const originalShow = Object.getOwnPropertyDescriptor(HTMLDialogElement.prototype, "showModal");
const originalClose = Object.getOwnPropertyDescriptor(HTMLDialogElement.prototype, "close");
function button(label: string) { return document.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`)!; }
async function clickText(text: string) {
  const target = Array.from(document.querySelectorAll("button")).find(item => item.textContent === text)!;
  target.click();
  await flushPromises();
}

beforeEach(() => {
  vi.clearAllMocks();
  fetchPdf = vi.fn().mockResolvedValue(new Response("%PDF-1.7\nbody"));
  vi.stubGlobal("fetch", fetchPdf);
  vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} });
  Object.defineProperty(HTMLDialogElement.prototype, "showModal", { configurable: true, value() { this.setAttribute("open", ""); } });
  Object.defineProperty(HTMLDialogElement.prototype, "close", { configurable: true, value() { this.removeAttribute("open"); this.dispatchEvent(new Event("close")); } });
  readPdf.mockResolvedValue(new NodeBlob(["%PDF-1.7\nbody"], { type: "application/pdf" }));
  render.mockImplementation(() => ({ promise: Promise.resolve(), cancel: vi.fn() }));
  getPage.mockImplementation(async () => ({ getViewport: ({ scale }: { scale: number }) => ({ width: 600 * scale, height: 800 * scale }), render }));
  destroy.mockResolvedValue(undefined);
  getDocument.mockImplementation(() => ({ promise: Promise.resolve({ numPages: 2, getPage }), destroy }));
});
afterEach(() => {
  wrapper?.unmount();
  document.body.innerHTML = "";
  vi.unstubAllGlobals();
  if (originalShow) Object.defineProperty(HTMLDialogElement.prototype, "showModal", originalShow); else Reflect.deleteProperty(HTMLDialogElement.prototype, "showModal");
  if (originalClose) Object.defineProperty(HTMLDialogElement.prototype, "close", originalClose); else Reflect.deleteProperty(HTMLDialogElement.prototype, "close");
});

describe("resource PDF preview", () => {
  it("opens a viewer and validates the PDF without saving, then downloads only on explicit action", async () => {
    wrapper = mount(ResourcePdfPreview, { props: { resource }, attachTo: document.body });
    await flushPromises();
    expect(document.querySelector("dialog")?.open).toBe(true);
    expect(readPdf).toHaveBeenCalledWith(expect.any(Response), resource.fileSizeBytes);
    expect(getDocument).toHaveBeenCalledWith(expect.objectContaining({ data: expect.any(Uint8Array), useWasm: false }));
    expect(document.querySelector("canvas")?.getAttribute("aria-label")).toContain("page 1 of 2");
    expect(savePdf).not.toHaveBeenCalled();
    await clickText("Download PDF");
    expect(savePdf).toHaveBeenCalledWith(await readPdf.mock.results[0].value, resource);
    expect(fetchPdf).toHaveBeenCalledTimes(1);
  });

  it("supports page navigation and zoom without saving a file", async () => {
    wrapper = mount(ResourcePdfPreview, { props: { resource }, attachTo: document.body });
    await flushPromises();
    expect(button("Previous page").disabled).toBe(true);
    button("Next page").click();
    await flushPromises();
    expect(getPage).toHaveBeenLastCalledWith(2);
    expect(button("Next page").disabled).toBe(true);
    expect(button("Previous page").disabled).toBe(false);
    const select = document.querySelector("select")!;
    select.value = "2";
    select.dispatchEvent(new Event("change"));
    await flushPromises();
    expect(render).toHaveBeenCalledTimes(3);
    expect(savePdf).not.toHaveBeenCalled();
  });

  it("shows a retry state when fetching fails and disables download until validation succeeds", async () => {
    fetchPdf.mockRejectedValueOnce(new Error("Offline"));
    wrapper = mount(ResourcePdfPreview, { props: { resource }, attachTo: document.body });
    await flushPromises();
    expect(document.querySelector('[role="alert"]')?.textContent).toContain("couldn’t be previewed");
    expect(document.querySelector<HTMLButtonElement>(".pdf-download")?.disabled).toBe(true);
    expect(savePdf).not.toHaveBeenCalled();
    await clickText("Try preview again");
    expect(document.querySelector('[role="alert"]')).toBeNull();
    expect(document.querySelector<HTMLButtonElement>(".pdf-download")?.disabled).toBe(false);
  });

  it("never parses or saves an invalid PDF", async () => {
    readPdf.mockRejectedValueOnce(new Error("Not a PDF"));
    wrapper = mount(ResourcePdfPreview, { props: { resource }, attachTo: document.body });
    await flushPromises();
    expect(getDocument).not.toHaveBeenCalled();
    expect(savePdf).not.toHaveBeenCalled();
    expect(document.querySelector<HTMLButtonElement>(".pdf-download")?.disabled).toBe(true);
  });

  it("switches documents with a compact picker and next/previous controls while retaining the same open viewer", async () => {
    wrapper = mount(ResourcePdfPreview, { props: { resource, resources: [resource, transfer] }, attachTo: document.body });
    await flushPromises();
    const viewer = document.querySelector("dialog");
    expect(button("Previous document").disabled).toBe(true);
    button("Next page").click();
    await flushPromises();
    button("Next document").click();
    expect(wrapper.emitted("select")?.[0]).toEqual([transfer]);
    await wrapper.setProps({ resource: transfer });
    await flushPromises();
    expect(document.querySelector("dialog")).toBe(viewer);
    expect(viewer?.open).toBe(true);
    expect(document.querySelector("#pdf-preview-title")?.textContent).toBe(transfer.title);
    expect(document.querySelector("canvas")?.getAttribute("aria-label")).toContain("page 1 of 2");
    expect(document.querySelector(".pdf-document-tabs")).toBeNull();
    expect(document.querySelector(".pdf-document-picker")).toBeNull();
    expect(button("Next document").disabled).toBe(true);
    expect(button("Previous document").disabled).toBe(false);
    expect(savePdf).not.toHaveBeenCalled();
    await clickText("Download PDF");
    expect(savePdf).toHaveBeenCalledWith(expect.anything(), transfer);
    button("Other documents").click();
    await flushPromises();
    expect(document.querySelector('.pdf-document-picker [aria-pressed="true"]')?.textContent).toContain(transfer.title);
    document.querySelector<HTMLButtonElement>(".pdf-document-picker button")!.click();
    expect(wrapper.emitted("select")?.[1]).toEqual([resource]);
    await flushPromises();
    expect(document.querySelector(".pdf-document-picker")).toBeNull();
    button("Previous document").click();
    expect(wrapper.emitted("select")?.[2]).toEqual([resource]);
    expect(wrapper.emitted("close")).toBeUndefined();
  });

  it("dismisses the document picker with Escape without closing the PDF viewer", async () => {
    wrapper = mount(ResourcePdfPreview, { props: { resource, resources: [resource, transfer] }, attachTo: document.body });
    await flushPromises();
    button("Other documents").click();
    await flushPromises();
    const choice = document.querySelector<HTMLButtonElement>(".pdf-document-picker button")!;
    choice.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
    await flushPromises();
    expect(document.querySelector(".pdf-document-picker")).toBeNull();
    expect(document.querySelector("dialog")?.open).toBe(true);
    expect(document.activeElement).toBe(button("Other documents"));
    expect(wrapper.emitted("close")).toBeUndefined();
  });

  it("aborts the old document and ignores its late response after switching", async () => {
    let finishFirst!: (response: Response) => void;
    fetchPdf.mockImplementationOnce(() => new Promise<Response>(resolve => { finishFirst = resolve; }));
    wrapper = mount(ResourcePdfPreview, { props: { resource, resources: [resource, transfer] }, attachTo: document.body });
    expect(document.querySelector<HTMLButtonElement>(".pdf-download")?.disabled).toBe(true);
    await wrapper.setProps({ resource: transfer });
    expect(fetchPdf.mock.calls[0][1].signal.aborted).toBe(true);
    await flushPromises();
    finishFirst(new Response("%PDF-1.7\nbody"));
    await flushPromises();
    expect(document.querySelector("#pdf-preview-title")?.textContent).toBe(transfer.title);
    expect(getDocument).toHaveBeenCalledTimes(1);
    await clickText("Download PDF");
    expect(savePdf).toHaveBeenCalledWith(expect.anything(), transfer);
  });

  it("expands the PDF when browser fullscreen is unavailable and Escape returns to the open viewer", async () => {
    wrapper = mount(ResourcePdfPreview, { props: { resource }, attachTo: document.body });
    await flushPromises();
    button("View PDF fullscreen").click();
    await flushPromises();
    expect(document.querySelector("dialog")?.classList.contains("pdf-expanded")).toBe(true);
    expect(button("Exit fullscreen")).toBeTruthy();
    document.querySelector("dialog")!.dispatchEvent(new Event("cancel", { cancelable: true }));
    await flushPromises();
    expect(document.querySelector("dialog")?.open).toBe(true);
    expect(document.querySelector("dialog")?.classList.contains("pdf-expanded")).toBe(false);
    expect(button("View PDF fullscreen")).toBeTruthy();
    expect(wrapper.emitted("close")).toBeUndefined();
    expect(savePdf).not.toHaveBeenCalled();
  });

  it("requests native fullscreen on the viewer shell and keeps its icon synchronized with browser exit", async () => {
    wrapper = mount(ResourcePdfPreview, { props: { resource }, attachTo: document.body });
    await flushPromises();
    const shell = document.querySelector<HTMLDivElement>(".pdf-fullscreen-shell")!;
    const originalElement = Object.getOwnPropertyDescriptor(document, "fullscreenElement");
    const originalExit = Object.getOwnPropertyDescriptor(document, "exitFullscreen");
    let active: Element | null = null;
    Object.defineProperty(document, "fullscreenElement", { configurable: true, get: () => active });
    const exit = vi.fn(async () => { active = null; document.dispatchEvent(new Event("fullscreenchange")); });
    Object.defineProperty(document, "exitFullscreen", { configurable: true, value: exit });
    shell.requestFullscreen = vi.fn(async () => { active = shell; document.dispatchEvent(new Event("fullscreenchange")); });
    try {
      button("View PDF fullscreen").click();
      await flushPromises();
      expect(shell.requestFullscreen).toHaveBeenCalledTimes(1);
      expect(button("Exit fullscreen").getAttribute("aria-pressed")).toBe("true");
      await document.exitFullscreen();
      await flushPromises();
      expect(button("View PDF fullscreen").getAttribute("aria-pressed")).toBe("false");
      expect(document.querySelector("dialog")?.open).toBe(true);
    } finally {
      if (originalElement) Object.defineProperty(document, "fullscreenElement", originalElement); else Reflect.deleteProperty(document, "fullscreenElement");
      if (originalExit) Object.defineProperty(document, "exitFullscreen", originalExit); else Reflect.deleteProperty(document, "exitFullscreen");
    }
  });

  it("restores focus and scrolling on close, and aborts a pending fetch on unmount", async () => {
    const trigger = document.createElement("button");
    document.body.append(trigger);
    trigger.focus();
    document.body.style.overflow = "auto";
    fetchPdf.mockImplementation(() => new Promise(() => undefined));
    wrapper = mount(ResourcePdfPreview, { props: { resource }, attachTo: document.body });
    expect(document.body.style.overflow).toBe("hidden");
    button("Close PDF preview").click();
    await flushPromises();
    expect(wrapper.emitted("close")).toHaveLength(1);
    expect(document.activeElement).toBe(trigger);
    expect(document.body.style.overflow).toBe("auto");
    wrapper.unmount();
    expect(fetchPdf.mock.calls[0][1].signal.aborted).toBe(true);
    expect(savePdf).not.toHaveBeenCalled();
  });
});
