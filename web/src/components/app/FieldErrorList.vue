<script setup lang="ts">
import { computed } from 'vue'
import type { ApiError } from '@/api/problem'
import { type FieldLabels, noticeFieldErrors } from '@/utils/fieldErrors'

/**
 * The field errors of a refusal that no input of the form shows under itself, for the slot of an ErrorNotice: each
 * with the name the screen gives the field and the message in the language of the page, never the raw path.
 */
const props = withDefaults(defineProps<{ error: ApiError | null; labels: FieldLabels; shown?: readonly string[]; limit?: number }>(), { shown: () => [], limit: 6 })
const lines = computed(() => noticeFieldErrors(props.error, props.labels, props.shown, props.limit))
</script>

<template>
  <template v-for="(line, i) in lines" :key="i"><br /><span class="muted" data-slot="field-error">{{ line }}</span></template>
</template>
