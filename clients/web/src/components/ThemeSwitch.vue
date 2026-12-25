<script setup lang="ts">
import { Monitor, Moon, Sun, SunMoon } from '@lucide/vue';
import { setMode, setStyle, theme } from '@/lib/theme';
</script>

<template>
  <div class="row" style="gap: 6px">
    <div class="segmented" role="group" aria-label="Style">
      <button
        type="button"
        :aria-pressed="theme.style === 'cyber'"
        @click="setStyle('cyber')"
      >
        Cyber
      </button>
      <button
        type="button"
        :aria-pressed="theme.style === 'retro'"
        @click="setStyle('retro')"
      >
        Retro
      </button>
    </div>
    <div class="segmented" role="group" aria-label="Mode">
      <button
        type="button"
        title="Light"
        :aria-pressed="theme.chosen === 'light'"
        @click="setMode('light')"
      >
        <Sun aria-hidden="true" /><span class="sr-only">Light</span>
      </button>
      <button
        type="button"
        title="Dark"
        :aria-pressed="theme.chosen === 'dark'"
        @click="setMode('dark')"
      >
        <Moon aria-hidden="true" /><span class="sr-only">Dark</span>
      </button>
      <button
        type="button"
        title="Follow the system"
        :aria-pressed="theme.chosen === undefined"
        @click="setMode(undefined)"
      >
        <Monitor aria-hidden="true" /><span class="sr-only">System</span>
      </button>
      <button
        type="button"
        title="By the clock: light from 7:00 to 19:00"
        :aria-pressed="theme.chosen === 'cycle'"
        @click="setMode('cycle')"
      >
        <SunMoon aria-hidden="true" /><span class="sr-only">By the clock</span>
      </button>
    </div>
  </div>
</template>
