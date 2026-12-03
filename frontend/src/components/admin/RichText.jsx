import ReactQuill, { Quill } from "react-quill-new";
import "react-quill-new/dist/quill.snow.css";

// Everything the editor can apply is saved as inline CSS, so the public page renders it as written.
export const FONTS = ["Outfit", "Manrope", "Georgia", "Times New Roman", "Arial", "Verdana", "Courier New"];
export const SIZES = ["12px", "14px", "16px", "18px", "20px", "24px", "32px", "40px"];
export const LINE_HEIGHTS = ["1", "1.25", "1.5", "1.75", "2", "2.5"];
export const SPACINGS = ["normal", "0.02em", "0.05em", "0.1em", "0.2em"];
export const CASES = ["none", "uppercase", "lowercase", "capitalize"];
export const WEIGHTS = ["300", "400", "500", "600", "700", "800"];
// Named styles in the "Style" dropdown: block formats and inline formats applied together.
export const PRESETS = {
  normal: { block: { header: false, blockquote: false, lineheight: false, align: false }, inline: { size: false, font: false, color: false, background: false, weight: false, transform: false, spacing: false } },
  h2: { block: { header: 2, blockquote: false }, inline: { size: false, weight: false, transform: false, spacing: false } },
  h3: { block: { header: 3, blockquote: false }, inline: { size: false, weight: false, transform: false, spacing: false } },
  h4: { block: { header: 4, blockquote: false }, inline: { size: false, weight: false, transform: false, spacing: false } },
  lead: { block: { header: false, blockquote: false, lineheight: "1.5" }, inline: { size: "20px", weight: false, transform: false, spacing: false } },
  caption: { block: { header: false, blockquote: false, lineheight: "1.5" }, inline: { size: "14px", color: "#6b7280", weight: false, transform: false, spacing: false } },
  label: { block: { header: false, blockquote: false }, inline: { size: "12px", weight: "600", transform: "uppercase", spacing: "0.1em" } },
  quote: { block: { header: false, blockquote: true }, inline: { size: false, weight: false, transform: false, spacing: false } },
};

const { Scope, StyleAttributor } = Quill.import("parchment");
const reg = (Format, whitelist) => { Format.whitelist = whitelist; Quill.register(Format, true); };
reg(Quill.import("attributors/style/font"), FONTS);
reg(Quill.import("attributors/style/size"), SIZES);
Quill.register(Quill.import("attributors/style/align"), true);
Quill.register({
  "formats/lineheight": new StyleAttributor("lineheight", "line-height", { scope: Scope.BLOCK, whitelist: LINE_HEIGHTS }),
  "formats/spacing": new StyleAttributor("spacing", "letter-spacing", { scope: Scope.INLINE, whitelist: SPACINGS }),
  "formats/transform": new StyleAttributor("transform", "text-transform", { scope: Scope.INLINE, whitelist: CASES }),
  "formats/weight": new StyleAttributor("weight", "font-weight", { scope: Scope.INLINE, whitelist: WEIGHTS }),
}, true);

function applyPreset(value) {
  const quill = this.quill;
  const preset = PRESETS[value];
  const range = quill.getSelection(true);
  if (!preset || !range) return;
  const lines = quill.getLines(range.index, Math.max(range.length, 1));
  const start = quill.getIndex(lines[0]);
  const last = lines[lines.length - 1];
  const end = quill.getIndex(last) + last.length();
  Object.entries(preset.block).forEach(([k, v]) => quill.formatLine(start, end - start, k, v, "user"));
  Object.entries(preset.inline).forEach(([k, v]) => quill.formatText(start, end - start, k, v, "user"));
}

const MODULES = {
  toolbar: {
    container: [
      [{ preset: Object.keys(PRESETS) }],
      [{ font: [false, ...FONTS] }, { size: [false, ...SIZES] }, { weight: [false, ...WEIGHTS] }],
      ["bold", "italic", "underline", "strike"],
      [{ color: [] }, { background: [] }],
      [{ script: "sub" }, { script: "super" }],
      [{ lineheight: [false, ...LINE_HEIGHTS] }, { spacing: [false, ...SPACINGS] }, { transform: [false, ...CASES] }],
      [{ align: [] }],
      [{ list: "ordered" }, { list: "bullet" }, { indent: "-1" }, { indent: "+1" }],
      ["blockquote", "code", "link"],
      ["clean"],
    ],
    handlers: { preset: applyPreset },
  },
};
const FORMATS = [
  "font", "size", "weight", "header", "bold", "italic", "underline", "strike", "color", "background",
  "script", "lineheight", "spacing", "transform", "align", "list", "indent", "blockquote", "code", "link",
];
const isEmptyHtml = (v) => !v || /^(<p[^>]*>(<br>|\s)*<\/p>\s*)*$/.test(v);

export default function RichText({ value, onChange, placeholder = "", testId }) {
  return (
    <div className="cms-quill blog-rich-editor mt-2" data-testid={testId}>
      <ReactQuill
        theme="snow"
        value={value || ""}
        onChange={(v) => onChange(isEmptyHtml(v) ? "" : v)}
        modules={MODULES}
        formats={FORMATS}
        placeholder={placeholder}
      />
    </div>
  );
}
