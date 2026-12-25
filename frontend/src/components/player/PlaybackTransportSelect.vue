<!-- SPDX-License-Identifier: GPL-3.0-or-later -->
<template>
  <div class="transport-row">
    <label for="playback-transport">
      Playback transport
      <span class="transport-active">Active: {{ activeTransport.toUpperCase() }}</span>
    </label>
    <select
      id="playback-transport"
      :value="modelValue"
      aria-label="Playback transport"
      @change="emit('update:modelValue', $event.target.value)"
    >
      <option value="auto">Auto</option>
      <option value="hls">HLS</option>
      <option value="wss">WSS / MSE</option>
      <option value="webrtc" :disabled="!webrtcAvailable">
        WebRTC{{ webrtcAvailable ? "" : " (not available on this VPS)" }}
      </option>
    </select>
  </div>
</template>

<script setup>
defineProps({
  modelValue: {
    type: String,
    default: "auto",
  },
  activeTransport: {
    type: String,
    default: "hls",
  },
  webrtcAvailable: {
    type: Boolean,
    default: false,
  },
});

const emit = defineEmits(["update:modelValue"]);
</script>

<style scoped>
.transport-row {
  display: flex;
  flex-direction: column;
  gap: 6px;
  margin: 10px 0 14px;
}
.transport-row label {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  color: rgba(255, 255, 255, 0.72);
  font-size: 11px;
  font-weight: 800;
  letter-spacing: 0.4px;
}
.transport-active {
  color: #ff7aa0;
  font-size: 10px;
  letter-spacing: 0.7px;
}
.transport-row select {
  width: 100%;
  min-height: 42px;
  padding: 9px 11px;
  border: 1px solid rgba(255, 255, 255, 0.18);
  border-radius: 8px;
  background: rgba(255, 255, 255, 0.08);
  color: #fff;
  font: inherit;
  font-size: 13px;
}
.transport-row select option {
  color: #111;
}
</style>
