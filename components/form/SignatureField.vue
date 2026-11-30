<template>
  <div
      :id="`field_${formId}_${field.id}`"
      :class="getFieldClasses()"
      class="gfield gfield_contains_signature"
  >
    <label
        :for="mode === 'type' ? `input_${formId}_${field.id}_textinput` : `input_${formId}_${field.id}`"
        class="gfield_label"
    >
      {{ field.label }}
      <span v-if="field.isRequired" class="gfield_required">
        <span class="gfield_required_asterisk">*</span>
      </span>
    </label>

    <div
        v-if="field.description && field.descriptionPlacement === 'above'"
        class="gfield_description gfield_description_above_input"
        :id="`gfield_description_${formId}_${field.id}`"
    >
      {{ field.description }}
    </div>

    <div class="ginput_container ginput_container_signature">
      <div
          class="gfield_signature_ui_container"
          :style="{ maxWidth: `${settings.boxWidth}px` }"
      >
        <div
            ref="padContainer"
            class="gfield_signature_container"
            :class="{ 'gfield_signature_container--type': mode === 'type' }"
            :style="containerStyle"
        >
          <canvas
              v-show="mode === 'draw'"
              :id="`input_${formId}_${field.id}`"
              ref="canvas"
              class="gfield_signature_canvas"
              style="display: block; touch-action: none;"
              tabindex="0"
              role="img"
              :aria-label="`${field.label}: signature pad`"
              :aria-describedby="getAriaDescribedBy()"
              :aria-invalid="hasError"
              @pointerdown="onPointerDown"
              @pointermove="onPointerMove"
              @pointerup="onPointerUp"
              @pointercancel="onPointerUp"
              @lostpointercapture="onPointerUp"
          ></canvas>

          <input
              v-if="mode === 'type'"
              :id="`input_${formId}_${field.id}_textinput`"
              ref="textInput"
              v-model="typedText"
              type="text"
              class="gfield_signature_text_input"
              :style="{ fontFamily: currentFontFamily, color: settings.penColor }"
              placeholder="Type your signature"
              autocomplete="off"
              :disabled="field.disabled"
              :aria-describedby="getAriaDescribedBy()"
              :aria-invalid="hasError"
              :aria-required="field.isRequired"
              @input="onTypedInput"
          />
        </div>

        <div class="gfield_signature_toolbar">
          <div
              v-if="mode === 'type' && settings.showFontOptions"
              class="gfield_signature_font_options"
              role="radiogroup"
              aria-label="Font options"
          >
            <button
                v-for="(font, key) in fontOptions"
                :key="key"
                type="button"
                role="radio"
                class="gfield_signature_font_option"
                :class="{ 'is-selected': fontKey === key }"
                :aria-checked="fontKey === key"
                :aria-label="`${fontLabel}, ${font.name} style`"
                :style="{ fontFamily: font.family, color: settings.penColor }"
                @click="selectFont(key)"
            >
              {{ fontLabel }}
            </button>
          </div>

          <div class="gfield_signature_toolbar_actions">
            <button
                v-if="mode === 'draw'"
                type="button"
                class="gfield_signature_button gfield_signature_text_button"
                @click="setMode('type')"
            >
              Type instead
            </button>
            <button
                v-else
                type="button"
                class="gfield_signature_button gfield_signature_draw_button"
                @click="setMode('draw')"
            >
              Draw instead
            </button>
            <button
                type="button"
                class="gfield_signature_button gfield_signature_reset_button"
                :disabled="!modelValue"
                @click="clearSignature"
            >
              Clear
            </button>
          </div>
        </div>

        <!-- Inline visually-hidden styles so the live region stays hidden even
             when the consuming site doesn't load this package's stylesheet. -->
        <div
            class="gfield_signature_status screen-reader-text"
            role="status"
            aria-live="polite"
            style="position: absolute; width: 1px; height: 1px; padding: 0; margin: -1px; overflow: hidden; clip: rect(0, 0, 0, 0); white-space: nowrap; border: 0;"
        >
          {{ statusMessage }}
        </div>
      </div>
    </div>

    <div
        v-if="field.description && field.descriptionPlacement !== 'above' && field.descriptionPlacement !== 'hidden'"
        class="gfield_description gfield_description_below_input"
        :id="`gfield_description_${formId}_${field.id}`"
    >
      {{ field.description }}
    </div>

    <div
        v-if="hasError && errorMessage"
        class="gfield_validation_message"
        :id="`validation_message_${formId}_${field.id}`"
    >
      {{ errorMessage }}
    </div>
  </div>
</template>

<script setup>
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { getGridColumnClass } from '../composables/useGridClass'

const props = defineProps({
  field: {
    type: Object,
    required: true,
  },
  modelValue: {
    type: String,
    default: "",
  },
  formId: {
    type: [String, Number],
    required: true,
  },
  errorMessage: {
    type: String,
    default: "",
  },
  hasError: {
    type: Boolean,
    default: false,
  },
});

const emit = defineEmits(["update:modelValue"]);

// Matches the Signature Add-On's fixed pad height ratio, doubled for touch use.
const PAD_HEIGHT = 180;

// Same font stacks the Signature Add-On offers for typed signatures.
const fontOptions = {
  script: { name: 'Script', family: '"Snell Roundhand", "Segoe Script", cursive' },
  handwritten: { name: 'Handwritten', family: '"Bradley Hand", "Comic Sans MS", cursive' },
  print: { name: 'Print', family: '"Noteworthy", "Segoe Print", cursive' },
};

const isBlank = (value) => value === undefined || value === null || value === '';

// Field settings, with the Signature Add-On's own defaults
// (GF_Field_Signature::get_field_input / get_signaturepad_init_options).
const settings = computed(() => {
  const field = props.field;
  const penSize = isBlank(field.penSize) ? 2 : Number(field.penSize) || 2;
  const boxWidth = isBlank(field.boxWidth) ? 300 : Number(field.boxWidth) || 300;
  const borderWidth = isBlank(field.borderWidth) ? 2 : Number(field.borderWidth) || 0;

  return {
    penSize,
    penColor: field.penColor || '#000000',
    backgroundColor: field.backgroundColor || '#FFFFFF',
    borderColor: field.borderColor || '#757575',
    borderStyle: (field.borderStyle || 'dashed').toLowerCase(),
    borderWidth,
    boxWidth,
    showFontOptions: !(field.showFontOptions === false || field.showFontOptions === 0 || field.showFontOptions === '0'),
    defaultFont: fontOptions[field.defaultFont] ? field.defaultFont : 'script',
  };
});

const containerStyle = computed(() => ({
  height: `${PAD_HEIGHT}px`,
  borderStyle: settings.value.borderStyle,
  borderWidth: `${settings.value.borderWidth}px`,
  borderColor: settings.value.borderColor,
  backgroundColor: settings.value.backgroundColor,
}));

const canvas = ref(null);
const textInput = ref(null);
const padContainer = ref(null);
const mode = ref('draw');
const typedText = ref('');
const fontKey = ref(settings.value.defaultFont);
const statusMessage = ref('');

const currentFontFamily = computed(() => fontOptions[fontKey.value].family);
const fontLabel = computed(() => typedText.value.trim() || 'Your Name');

// Strokes are kept in CSS-pixel coordinates so the pad can be redrawn
// after a resize (resizing a canvas wipes its bitmap).
let strokes = [];
let activeStroke = null;
let resizeObserver = null;
// Value this component last emitted, so external resets can be told apart.
let lastEmitted = '';

const getContext = () => canvas.value?.getContext('2d') || null;

const resizeCanvas = () => {
  const el = canvas.value;
  if (!el || !padContainer.value) return;

  const width = padContainer.value.clientWidth;
  const height = padContainer.value.clientHeight;
  if (!width || !height) return;

  const ratio = Math.max(window.devicePixelRatio || 1, 1);
  el.width = Math.round(width * ratio);
  el.height = Math.round(height * ratio);
  el.style.width = `${width}px`;
  el.style.height = `${height}px`;

  const ctx = getContext();
  ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
  redraw();
};

const strokeWidth = () => settings.value.penSize * 1.25;

const drawStroke = (ctx, points) => {
  if (points.length === 0) return;

  ctx.strokeStyle = settings.value.penColor;
  ctx.fillStyle = settings.value.penColor;
  ctx.lineWidth = strokeWidth();
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  if (points.length === 1) {
    ctx.beginPath();
    ctx.arc(points[0].x, points[0].y, strokeWidth() / 2, 0, Math.PI * 2);
    ctx.fill();
    return;
  }

  // Quadratic curves through segment midpoints give a smooth line.
  ctx.beginPath();
  ctx.moveTo(points[0].x, points[0].y);
  for (let i = 1; i < points.length - 1; i++) {
    const midX = (points[i].x + points[i + 1].x) / 2;
    const midY = (points[i].y + points[i + 1].y) / 2;
    ctx.quadraticCurveTo(points[i].x, points[i].y, midX, midY);
  }
  const last = points[points.length - 1];
  ctx.lineTo(last.x, last.y);
  ctx.stroke();
};

const redraw = () => {
  const ctx = getContext();
  if (!ctx) return;

  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, canvas.value.width, canvas.value.height);
  ctx.restore();

  strokes.forEach(points => drawStroke(ctx, points));
};

const getPoint = (event) => {
  const rect = canvas.value.getBoundingClientRect();
  return { x: event.clientX - rect.left, y: event.clientY - rect.top };
};

const onPointerDown = (event) => {
  if (props.field.disabled || mode.value !== 'draw') return;
  if (event.pointerType === 'mouse' && event.button !== 0) return;

  event.preventDefault();
  canvas.value.setPointerCapture?.(event.pointerId);
  activeStroke = [getPoint(event)];
  strokes.push(activeStroke);
  redraw();
};

const onPointerMove = (event) => {
  if (!activeStroke) return;

  event.preventDefault();
  const point = getPoint(event);
  const previous = activeStroke[activeStroke.length - 1];
  // Skip sub-2px moves (Signature Pad's minDistance) to keep curves smooth.
  if (Math.hypot(point.x - previous.x, point.y - previous.y) < 2) return;

  activeStroke.push(point);
  redraw();
};

const onPointerUp = () => {
  if (!activeStroke) return;

  activeStroke = null;
  emitValue(exportDrawing());
};

// The Signature Add-On expects a PNG data URI with the pad's background
// color appended; GFSignature::save_signature() strips it and uses it to
// make the background transparent in the stored image.
const withBackground = (dataUrl) => `${dataUrl};background-color:${settings.value.backgroundColor}`;

const exportDrawing = () => {
  if (strokes.length === 0 || !canvas.value) return '';

  const el = canvas.value;
  const out = document.createElement('canvas');
  out.width = el.width;
  out.height = el.height;

  const ctx = out.getContext('2d');
  ctx.fillStyle = settings.value.backgroundColor;
  ctx.fillRect(0, 0, out.width, out.height);
  ctx.drawImage(el, 0, 0);

  return withBackground(out.toDataURL('image/png'));
};

// Mirrors the Signature Add-On's text rasterization: 40% of the pad height,
// vertically centered, 20px left inset.
const exportTyped = () => {
  const text = typedText.value.trim();
  if (!text || !padContainer.value) return '';

  const ratio = Math.max(window.devicePixelRatio || 1, 1);
  const width = padContainer.value.clientWidth || settings.value.boxWidth;
  const height = padContainer.value.clientHeight || PAD_HEIGHT;

  const out = document.createElement('canvas');
  out.width = Math.round(width * ratio);
  out.height = Math.round(height * ratio);

  const ctx = out.getContext('2d');
  ctx.scale(ratio, ratio);
  ctx.fillStyle = settings.value.backgroundColor;
  ctx.fillRect(0, 0, width, height);
  ctx.fillStyle = settings.value.penColor;
  ctx.font = `${Math.round(height * 0.4)}px ${currentFontFamily.value}`;
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'left';
  ctx.fillText(text, 20, height / 2, width - 40);

  return withBackground(out.toDataURL('image/png'));
};

const emitValue = (value) => {
  const wasEmpty = !lastEmitted;
  lastEmitted = value;
  emit("update:modelValue", value);

  if (wasEmpty && value) {
    statusMessage.value = 'Signature added.';
  } else if (!value) {
    statusMessage.value = 'Signature cleared.';
  }
};

const onTypedInput = () => {
  emitValue(exportTyped());
};

const selectFont = (key) => {
  fontKey.value = key;
  emitValue(exportTyped());
};

const resetPad = () => {
  strokes = [];
  activeStroke = null;
  typedText.value = '';
  redraw();
};

const clearSignature = () => {
  resetPad();
  emitValue('');
  focusActiveInput();
};

const focusActiveInput = () => {
  nextTick(() => {
    if (mode.value === 'type') {
      textInput.value?.focus();
    } else {
      canvas.value?.focus();
    }
  });
};

const setMode = (newMode) => {
  if (mode.value === newMode) return;

  mode.value = newMode;
  resetPad();
  if (lastEmitted) emitValue('');

  nextTick(() => {
    if (newMode === 'draw') resizeCanvas();
    focusActiveInput();
  });
};

// Parent cleared the value (form reset, or field hidden by conditional logic).
watch(() => props.modelValue, (newValue) => {
  if (!newValue && lastEmitted) {
    lastEmitted = '';
    resetPad();
  }
});

// Pen/background settings changes need a redraw of the existing strokes.
watch(settings, () => redraw());

onMounted(() => {
  resizeCanvas();

  if (typeof ResizeObserver !== 'undefined' && padContainer.value) {
    resizeObserver = new ResizeObserver(() => {
      if (mode.value === 'draw') resizeCanvas();
    });
    resizeObserver.observe(padContainer.value);
  }
});

onBeforeUnmount(() => {
  resizeObserver?.disconnect();
  resizeObserver = null;
});

const getFieldClasses = () => {
  const classes = [
    `field_sublabel_${props.field.subLabelPlacement || "below"}`,
    `field_description_${props.field.descriptionPlacement || "below"}`,
    `gfield_visibility_${props.field.visibility || "visible"}`,
  ];

  if (props.field.labelPlacement) {
    classes.push(props.field.labelPlacement);
  }

  if (props.field.isRequired) {
    classes.push("gfield_contains_required");
  }

  if (props.hasError) {
    classes.push("gfield_error");
  }

  if (props.field.size) {
    classes.push(`field_size_${props.field.size}`);
  }

  if (props.field.cssClass) {
    classes.push(props.field.cssClass);
  }

  const gridClass = getGridColumnClass(props.field);
  if (gridClass) {
    classes.push(gridClass);
  }

  return classes.join(" ");
};

const getAriaDescribedBy = () => {
  const describedBy = [];

  if (props.field.description && props.field.descriptionPlacement !== 'hidden') {
    describedBy.push(`gfield_description_${props.formId}_${props.field.id}`);
  }

  if (props.hasError) {
    describedBy.push(`validation_message_${props.formId}_${props.field.id}`);
  }

  return describedBy.length > 0 ? describedBy.join(' ') : null;
};
</script>
