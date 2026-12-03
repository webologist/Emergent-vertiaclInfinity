import ReactQuill from "react-quill-new";
import "react-quill-new/dist/quill.snow.css";

// Rich-text field for blog story sections. Loaded lazily (Quill touches `document` at import time).
// Headings start at H3 because each story section already has an H2 title.
// The editor area uses the same `blog-rich` typography as the public article, so what you see is what is published.
const MODULES = {
  toolbar: [[{ header: [3, 4, false] }], ["bold", "italic", "underline"], [{ list: "ordered" }, { list: "bullet" }], ["blockquote", "link"], ["clean"]],
};
const FORMATS = ["header", "bold", "italic", "underline", "list", "blockquote", "link"];
const isEmptyHtml = (v) => !v || /^(<p>(<br>|\s)*<\/p>\s*)*$/.test(v);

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
