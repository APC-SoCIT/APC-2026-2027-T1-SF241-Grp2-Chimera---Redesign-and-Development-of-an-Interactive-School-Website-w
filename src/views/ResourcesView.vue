<script setup lang="ts">
import { computed, defineAsyncComponent, onBeforeUnmount, onMounted, ref } from "vue";
import { RouterLink } from "vue-router";
import PageHero from "@/components/PageHero.vue";
import ResourcePdfCover from "@/features/resources/ResourcePdfCover.vue";
import { getPublicResources } from "@/features/resources/api";
import { formatFileSize, type PublicResource } from "@/features/resources/model";
const ResourcePdfPreview = defineAsyncComponent(() => import("@/features/resources/ResourcePdfPreview.vue"));

const resources = ref<PublicResource[]>([]);
const loading = ref(true);
const loadError = ref(false);
const previewResource = ref<PublicResource | null>(null);
const selectedCategory = ref<string | null>(null);
let listingRequest: AbortController | undefined;
const groups = computed(() => {
  const categories = new Map<string, PublicResource[]>();
  for (const resource of resources.value) {
    const items = categories.get(resource.category) ?? [];
    items.push(resource);
    categories.set(resource.category, items);
  }
  return Array.from(categories, ([category, items]) => ({ category, items }));
});
const visibleGroups = computed(() => groups.value.filter(group => !selectedCategory.value || group.category === selectedCategory.value));

async function load() {
  listingRequest?.abort();
  const request = new AbortController();
  listingRequest = request;
  const timeout = window.setTimeout(() => request.abort(), 15_000);
  loading.value = true;
  loadError.value = false;
  try {
    resources.value = await getPublicResources(request.signal);
  } catch {
    loadError.value = true;
  } finally {
    window.clearTimeout(timeout);
    loading.value = false;
  }
}

onMounted(load);
onBeforeUnmount(() => { listingRequest?.abort(); });
</script>

<template>
  <PageHero class="resources-hero library-hero" eyebrow="School resources" title="The right form. A clearer next step." description="Browse, preview, and download the school documents you need. Take a look before you print." />
  <section class="section resources-section campus-library" aria-label="Available downloads" :aria-busy="loading">
    <div class="container">
      <p v-if="loading" class="empty-state" role="status">Loading available forms…</p>
      <div v-else-if="loadError" class="resource-state" role="alert">
        <h2>Forms couldn’t be loaded</h2>
        <p>Please try again, or contact the Registrar for the form you need.</p>
        <div class="resource-actions"><button class="button button-secondary" type="button" @click="load">Try again</button><RouterLink class="text-link" to="/contact#registrar">Contact the Registrar →</RouterLink></div>
      </div>
      <div v-else-if="!resources.length" class="resource-state" role="status">
        <h2>No forms available yet</h2>
        <p>New forms will appear here when available. Please contact the Registrar for assistance.</p>
        <RouterLink class="text-link" to="/contact#registrar">Contact the Registrar →</RouterLink>
      </div>
      <template v-else>
        <div class="library-category-bar">
          <div class="library-categories" role="group" aria-label="Filter resources by category">
            <button type="button" :aria-pressed="selectedCategory === null" @click="selectedCategory = null">All documents <span>{{ resources.length }}</span></button>
            <button v-for="group in groups" :key="group.category" type="button" :aria-pressed="selectedCategory === group.category" @click="selectedCategory = group.category">{{ group.category }} <span>{{ group.items.length }}</span></button>
          </div>
          <p>Preview first. Download when you’re ready.</p>
        </div>
        <section v-for="(group, index) in visibleGroups" :key="group.category" class="library-group" :aria-labelledby="`category-${index}`">
          <div class="library-group-heading"><h2 :id="`category-${index}`">{{ group.category }}</h2><span>{{ group.items.length }} {{ group.items.length === 1 ? 'document' : 'documents' }}</span></div>
          <ul class="library-grid">
            <li v-for="resource in group.items" :key="resource.id" class="library-document">
              <ResourcePdfCover :resource="resource" />
              <div class="library-document-copy">
                <p class="library-document-category">{{ resource.category }}</p>
                <h3>{{ resource.title }}</h3>
                <p class="library-document-meta">PDF <span aria-hidden="true">·</span> {{ formatFileSize(resource.fileSizeBytes) }}</p>
                <button class="button library-preview-button" type="button" aria-haspopup="dialog" :aria-label="`Preview ${resource.title}, PDF, ${formatFileSize(resource.fileSizeBytes)}`" @click="previewResource = resource">
                  <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" aria-hidden="true"><path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12Z" /><circle cx="12" cy="12" r="3" /></svg>
                  Preview document
                </button>
              </div>
            </li>
          </ul>
        </section>
      </template>
      <div class="library-help">
        <div><p class="eyebrow">Need a hand?</p><h2>Find the form that fits your next step.</h2><p>Taguig Learner's Certificate (TLC) scholarship forms are ready to preview and print. Confirm the requirements with the Registrar before submitting completed documents.</p></div>
        <div class="library-help-actions"><RouterLink class="text-link" to="/contact#registrar">Ask the Registrar</RouterLink><a class="text-link" href="https://www.sncstaguig.com/registration/tlc-forms">TLC forms on the previous website</a></div>
      </div>
    </div>
  </section>
  <ResourcePdfPreview v-if="previewResource" :resource="previewResource" :resources="resources" @select="previewResource = $event" @close="previewResource = null" />
</template>

<style scoped>
.library-hero{background:#faf8f5;border-bottom:1px solid #e6e0d7;color:#292421}
.library-hero :deep(h1){max-width:18ch;color:#292421;font-size:clamp(2.75rem,5.5vw,4.6rem);line-height:1.08}
.library-hero :deep(.eyebrow){color:#a72b20}
.library-hero :deep(p:not(.eyebrow)){max-width:42rem;color:#655b55}
.campus-library{padding-top:2rem;background:#faf8f5}
.library-category-bar{display:flex;align-items:center;justify-content:space-between;gap:1.5rem;padding-bottom:1.5rem;margin-bottom:2.5rem;border-bottom:1px solid #dedbd5}
.library-categories{display:flex;flex-wrap:wrap;gap:.6rem}
.library-categories button{display:inline-flex;align-items:center;justify-content:center;gap:.65rem;min-height:46px;padding:.6rem 1rem;border:1px solid #c9bdb2;border-radius:6px;background:#fff;color:#554e49;font:inherit;font-size:.85rem;font-weight:600;cursor:pointer}
.library-categories button[aria-pressed=true]{border-color:#a72b20;background:#a72b20;color:#fff}
.library-categories button span{display:grid;place-items:center;min-width:22px;height:22px;padding-inline:5px;border-radius:50%;background:#f0ece6;color:#554e49;font-size:.72rem}
.library-categories button[aria-pressed=true] span{background:#fff2;color:#fff}
.library-category-bar>p{flex:none;margin:0;color:#655b55;font-size:.8rem}
.library-group{margin-bottom:3rem}
.library-group-heading{display:flex;align-items:baseline;justify-content:space-between;gap:1rem;margin-bottom:1.25rem}
.library-group-heading h2{margin:0;font-size:clamp(1.5rem,2.8vw,2rem)}
.library-group-heading>span{color:#655b55;font-size:.8rem;white-space:nowrap}
.library-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:1.5rem;padding:0;margin:0;list-style:none}
.library-document{min-width:0;display:flex;flex-direction:column;background:#fff;border:1px solid #e0d9cf;border-radius:10px;overflow:hidden;transition:transform .2s ease,box-shadow .2s ease}
.library-document:nth-child(even) :deep(.document-cover){background:#ebede2}
.library-document-copy{display:flex;flex-direction:column;align-items:flex-start;flex:1;padding:1.5rem}
.library-document-category{margin:0 0 .75rem;color:#a72b20;font-size:.7rem;letter-spacing:.08em;font-weight:700;text-transform:uppercase}
.library-document h3{font-family:"DM Serif Text",Georgia,serif;font-weight:400;font-size:clamp(1.2rem,2vw,1.55rem);line-height:1.25;overflow-wrap:anywhere;margin:0 0 .75rem}
.library-document-meta{margin:0 0 1.4rem;font-size:.82rem;color:#655b55}
.library-document-meta span{margin-inline:.3rem}
.library-preview-button{margin-top:auto;min-height:48px;width:100%;display:flex;align-items:center;justify-content:center;gap:.65rem;border:1px solid #a72b20;border-radius:5px;background:#a72b20;color:#fff;font:inherit;font-size:.85rem;font-weight:700;cursor:pointer}
.library-preview-button:hover{background:#861e15;border-color:#861e15}
.library-help{display:flex;align-items:center;justify-content:space-between;gap:3rem;margin-top:3rem;padding-top:2.5rem;border-top:1px solid #dedbd5}
.library-help>div:first-child{max-width:650px}.library-help h2{font-size:clamp(1.5rem,3vw,2rem);margin:.6rem 0 1rem}.library-help p:not(.eyebrow){margin:0;color:#655b55;font-size:.9rem;line-height:1.75}
.library-help-actions{flex:none;display:flex;flex-direction:column;gap:1rem;font-size:.85rem}
button:focus-visible{outline:2px solid #a72b20;outline-offset:3px}
@media(hover:hover) and (pointer:fine){.library-document:hover{transform:translateY(-4px);box-shadow:0 12px 28px #4d332414}}
@media(max-width:1000px){.library-grid{grid-template-columns:repeat(2,minmax(0,1fr))}.library-category-bar{align-items:flex-start;flex-direction:column;gap:1rem}.library-help{align-items:flex-start;flex-direction:column;gap:1.5rem}}
@media(max-width:600px){.campus-library{padding-top:1.5rem}.library-grid{grid-template-columns:1fr;gap:1.2rem}.library-document-copy{padding:1.3rem}.library-document h3{font-size:1.5rem}.library-categories{gap:.5rem}.library-categories button{font-size:.78rem;padding:.55rem .7rem}.library-category-bar{margin-bottom:2rem}.library-help{margin-top:2rem;padding-top:2rem}}
@media(prefers-reduced-motion:reduce){.library-document{transition:none}}
</style>
