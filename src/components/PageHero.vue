<script setup lang="ts">
defineProps<{
  eyebrow?: string;
  title: string;
  description?: string;
}>();
</script>

<template>
  <section class="page-hero">
    <div class="container page-hero-inner">
      <p v-if="eyebrow" class="eyebrow">{{ eyebrow }}</p>
      <h1>{{ title }}</h1>
      <p v-if="description" class="page-hero-description">{{ description }}</p>
      <slot />
    </div>
  </section>
</template>
