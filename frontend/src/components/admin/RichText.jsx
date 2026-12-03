import ReactQuill, { Quill } from "react-quill-new";
import "react-quill-new/dist/quill.snow.css";

// Fonts and sizes the editor offers. Saved as inline styles, so the public page renders them as written.
export const FONTS = ["Outfit", "Manrope", "Georgia", "Times New Roman", "Arial", "Verdana", "Courier New"];
export const SIZES = ["12px", "14px", "16px", "18px", "20px", "24px", "32px", "40px"];

const Font = Quill.import("attributors/style/font");
Font.whitelist = FONTS;
Quill.register(Font, true);
const Size = Quill.import("attributors/style/size");
Size.whitelist = SIZES;
Quill.register(Size, true);
Quill.register(Quill.import("attributors/style/align"), true);

const MODULES = {
  toolbar: [
    [{ font: [false, ...FONTS] }, { size: [false, ...SIZES] }],
    [{ header: [2, 3, 4, false] }],
    ["bold", "italic", "underline", "strike"],
    [{ color: [] }, { background: [] }],
    [{ script: "sub" }, { script: "super" }],
    [{ align: [] }],
    [{ list: "ordered" }, { list: "bullet" }, { indent: "-1" }, { indent: "+1" }],
    ["blockquote", "code", "link"],
    ["clean"],
  ],
};
const FORMATS = [
  "font", "size", "header", "bold", "italic", "underline", "strike", "color", "background",
  "script", "align", "list", "indent", "blockquote", "code", "link",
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
