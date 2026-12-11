// @vitest-environment jsdom
import { flushPromises, mount } from "@vue/test-utils";
import { createMemoryHistory, createRouter } from "vue-router";
import { expect, it, vi } from "vitest";
import ResourcesView from "./ResourcesView.vue";

const { list } = vi.hoisted(() => ({ list: vi.fn() }));
vi.mock("@/features/resources/api", () => ({ getPublicResources: list }));
vi.mock("@/features/resources/ResourcePdfCover.vue", () => ({ default: { props: ["resource"], template: "<div />" } }));
vi.mock("@/features/resources/ResourcePdfPreview.vue", () => ({ __esModule: true, default: { name: "ResourcePdfPreview", props: ["resource", "resources"], emits: ["select", "close"], template: '<div class="test-preview" />' } }));

it("filters library categories and opens a preview that can still switch to other public documents", async () => {
  const form = { id: "1", title: "Application form", category: "Admission Forms", storagePath: "form.pdf", fileSizeBytes: 3922034 };
  const reference = { ...form, id: "2", title: "Reference document", category: "References" };
  list.mockResolvedValue([form, reference]);
  const router = createRouter({ history: createMemoryHistory(), routes: [{ path: "/:path(.*)*", component: ResourcesView }] });
  await router.push("/resources");
  const wrapper = mount(ResourcesView, { global: { plugins: [router] } });
  await flushPromises();
  expect(wrapper.findAll(".library-document")).toHaveLength(2);
  await wrapper.get('.library-categories button:nth-child(2)').trigger("click");
  expect(wrapper.findAll(".library-document")).toHaveLength(1);
  expect(wrapper.get(".library-document h3").text()).toBe(form.title);
  await wrapper.get(".library-preview-button").trigger("click");
  await flushPromises();
  const preview = wrapper.getComponent({ name: "ResourcePdfPreview" });
  expect(preview.props("resources")).toEqual([form, reference]);
  preview.vm.$emit("select", reference);
  await flushPromises();
  expect(preview.props("resource")).toEqual(reference);
  preview.vm.$emit("close");
  await flushPromises();
  expect(wrapper.find(".test-preview").exists()).toBe(false);
  await wrapper.get(".library-categories button").trigger("click");
  expect(wrapper.findAll(".library-document")).toHaveLength(2);
  wrapper.unmount();
});
