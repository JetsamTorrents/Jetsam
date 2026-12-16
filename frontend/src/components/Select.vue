<!-- SPDX-License-Identifier: GPL-3.0-or-later -->
<template>
  <div class="sel" :class="{ open, block, right: alignRight }" @keydown.esc="open = false">
    <button type="button" class="sel-btn" @click.stop="toggle" :aria-expanded="open" aria-haspopup="listbox" :aria-label="ariaLabel">
      <span v-if="current && current.flagHtml" class="sel-flag" v-html="current.flagHtml" aria-hidden="true"></span>
      <span class="sel-label">{{ current ? current.label : placeholder }}</span>
      <i class="fa-solid fa-chevron-down sel-chev" aria-hidden="true"></i>
    </button>
    <div v-if="open" class="sel-list" role="listbox" @click.stop>
      <button
        v-for="o in options"
        :key="String(o.value)"
        type="button"
        class="sel-opt"
        :class="{ active: isActive(o) }"
        role="option"
        :aria-selected="isActive(o)"
        @click="pick(o)"
      >
        <span v-if="o.flagHtml" class="sel-flag" v-html="o.flagHtml" aria-hidden="true"></span>
        <span>{{ o.label }}</span>
      </button>
    </div>
  </div>
</template>

<script setup>
import { ref, computed, watch } from "vue";

const props = defineProps({
  modelValue: { type: [String, Number], default: "" },
  options: { type: Array, default: () => [] },
  ariaLabel: { type: String, default: "" },
  placeholder: { type: String, default: "" },
  block: { type: Boolean, default: false },
  alignRight: { type: Boolean, default: false },
});
const emit = defineEmits(["update:modelValue"]);
const open = ref(false);
const current = computed(() => props.options.find((o) => String(o.value) === String(props.modelValue)) || null);
function isActive(o) { return String(o.value) === String(props.modelValue); }
function toggle() { open.value = !open.value; }
function pick(o) {
  emit("update:modelValue", o.value);
  open.value = false;
}
watch(open, (v) => {
  if (!v) return;
  const close = (e) => {
    if (!e.target.closest || !e.target.closest(".sel")) {
      open.value = false;
      document.removeEventListener("click", close);
    }
  };
  document.addEventListener("click", close);
});
</script>

<style scoped>
.sel { position: relative; display: inline-block; }
.sel.block { display: block; }
.sel-btn { display: flex; align-items: center; gap: 8px; width: 100%; background: rgba(255,255,255,0.08); border: 1px solid rgba(255,255,255,0.18); color: #fff; border-radius: 10px; padding: 9px 12px; font: inherit; font-size: 13.5px; font-weight: 700; min-height: 44px; cursor: pointer; text-align: left; white-space: nowrap; }
.sel-btn:hover, .sel.open .sel-btn { border-color: #05d9e8; }
.sel-label { overflow: hidden; text-overflow: ellipsis; }
.sel-chev { margin-left: auto; font-size: 11px; opacity: 0.7; transition: transform .18s; flex: 0 0 auto; }
.sel.open .sel-chev { transform: rotate(180deg); }
.sel-flag { display: inline-flex; align-items: center; flex: 0 0 auto; font-size: 15px; }
.sel-flag svg { display: block; border-radius: 3px; box-shadow: 0 0 0 1px rgba(255,255,255,0.22); }
.sel-list { position: absolute; left: 0; top: calc(100% + 6px); z-index: 60; min-width: 100%; width: max-content; max-width: min(320px, 86vw); background: rgba(9,9,16,0.97); border: 1px solid rgba(255,255,255,0.16); border-radius: 12px; padding: 6px; max-height: 280px; overflow-y: auto; box-shadow: 0 18px 50px rgba(0,0,0,0.6); animation: selIn .15s ease both; }
.sel.right .sel-list { left: auto; right: 0; }
@keyframes selIn { from { opacity: 0; transform: translateY(-4px); } to { opacity: 1; transform: none; } }
.sel-opt { display: flex; align-items: center; gap: 10px; width: 100%; background: transparent; border: none; color: #fff; font: inherit; font-size: 13.5px; font-weight: 600; padding: 9px 10px; border-radius: 8px; cursor: pointer; text-align: left; min-height: 40px; white-space: nowrap; }
.sel-opt:hover { background: rgba(255,255,255,0.08); }
.sel-opt.active { background: rgba(5,217,232,0.16); color: #05d9e8; }
:global(html.light) .sel-btn { background: rgba(20,22,28,0.06); border-color: rgba(20,22,28,0.22); color: #14161c; }
:global(html.light) .sel-list { background: #ffffff; border-color: rgba(20,22,28,0.14); box-shadow: 0 18px 50px rgba(20,22,28,0.18); }
:global(html.light) .sel-opt { color: #14161c; }
:global(html.light) .sel-opt:hover { background: rgba(20,22,28,0.06); }
:global(html.light) .sel-opt.active { background: rgba(5,150,180,0.14); color: #0369a1; }
</style>
