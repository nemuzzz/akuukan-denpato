import { Editor, Node as TiptapNode, createDocument, mergeAttributes } from '@tiptap/core';
import { EditorState } from '@tiptap/pm/state';
import { closeHistory } from '@tiptap/pm/history';
import StarterKit from '@tiptap/starter-kit';
import Paragraph from '@tiptap/extension-paragraph';
import CodeBlock from '@tiptap/extension-code-block';
import Link from '@tiptap/extension-link';
import Image from '@tiptap/extension-image';
import { Table, TableRow, TableHeader, TableCell } from '@tiptap/extension-table';
import { TextStyle, Color, FontSize } from '@tiptap/extension-text-style';
import { Placeholder } from '@tiptap/extensions';

const SAFE_ASSET_RE = /^assets\/[0-9a-f]{64}\.(?:png|jpg|jpeg|webp|gif)$/;
const SAFE_WIDTH_RE = /^\d{1,4}(?:\.\d+)?(?:px|%)$/;
const SAFE_LANG_RE = /^[A-Za-z0-9_+#.-]{1,24}$/;
const FONT_SIZE_LEGACY_MAP = {
  1: '0.75em',
  2: '0.85em',
  3: null,
  4: '1.15em',
  5: '1.35em',
  6: '1.6em',
  7: '1.9em',
};

function normalizeAssetRef(src) {
  const clean = String(src || '')
    .trim()
    .replace(/^(?:\.\.\/|\.\/|\/)+/, '');
  return SAFE_ASSET_RE.test(clean) ? clean : '';
}

function escapeAttrText(val) {
  return String(val || '').trim();
}

const WikiParagraph = Paragraph.extend({
  addAttributes() {
    return {
      ...this.parent?.(),
      class: {
        default: null,
        parseHTML: element => (element.classList.contains('ww-intro') ? 'ww-intro' : null),
        renderHTML: attrs => (attrs.class === 'ww-intro' ? { class: 'ww-intro' } : {}),
      },
    };
  },
});

const WikiCodeBlock = CodeBlock.extend({
  addAttributes() {
    return {
      language: {
        default: null,
        parseHTML: element => {
          const rawLang = element.getAttribute('data-lang') || '';
          if (SAFE_LANG_RE.test(rawLang.trim())) return rawLang.trim();
          const codeEl = element.firstElementChild;
          if (codeEl) {
            for (const cls of codeEl.classList) {
              if (cls.startsWith('language-')) {
                const candidate = cls.slice('language-'.length).trim();
                if (SAFE_LANG_RE.test(candidate)) return candidate;
              }
            }
          }
          return null;
        },
        renderHTML: () => ({}),
      },
    };
  },
  renderHTML({ node, HTMLAttributes }) {
    const lang = node.attrs.language && SAFE_LANG_RE.test(node.attrs.language) ? node.attrs.language : null;
    return [
      'pre',
      mergeAttributes(this.options.HTMLAttributes, HTMLAttributes, lang ? { 'data-lang': lang } : {}),
      ['code', 0],
    ];
  },
  addKeyboardShortcuts() {
    return {
      ...this.parent?.(),
      'Mod-Enter': () => this.editor.commands.exitCode(),
      'Shift-Enter': () => this.editor.commands.exitCode(),
    };
  },
});

const WikiLink = Link.extend({
  inclusive() {
    return false;
  },
  addAttributes() {
    return {
      href: {
        default: '#',
        parseHTML: element => element.getAttribute('href') || '#',
      },
      'data-entry': {
        default: null,
        parseHTML: element => element.getAttribute('data-entry') || null,
        renderHTML: attrs => (attrs['data-entry'] ? { 'data-entry': attrs['data-entry'] } : {}),
      },
      'data-entry-id': {
        default: null,
        parseHTML: element => element.getAttribute('data-entry-id') || null,
        renderHTML: attrs => (attrs['data-entry-id'] ? { 'data-entry-id': attrs['data-entry-id'] } : {}),
      },
      class: {
        default: null,
        parseHTML: element => (element.classList.contains('ww-missing-link') ? 'ww-missing-link' : null),
        renderHTML: attrs => (attrs.class === 'ww-missing-link' ? { class: 'ww-missing-link' } : {}),
      },
      title: {
        default: null,
        parseHTML: element => element.getAttribute('title') || null,
        renderHTML: attrs => (attrs.title ? { title: attrs.title } : {}),
      },
    };
  },
  parseHTML() {
    return [
      { tag: 'a[data-entry]' },
      { tag: 'a[data-entry-id]' },
      {
        tag: 'a[href]',
        getAttrs: dom => {
          const href = dom.getAttribute('href') || '';
          if (!/^(https?:\/\/|#)/i.test(href.trim())) return false;
          return null;
        },
      },
    ];
  },
  renderHTML({ HTMLAttributes }) {
    const attrs = { ...HTMLAttributes };
    const isInternal = Boolean(attrs['data-entry'] || attrs['data-entry-id']);
    if (isInternal) {
      attrs.href = '#';
      delete attrs.target;
      delete attrs.rel;
    } else if (/^https?:\/\//i.test(String(attrs.href || '').trim())) {
      attrs.target = '_blank';
      attrs.rel = 'noopener noreferrer';
    } else {
      attrs.href = '#';
    }
    return ['a', attrs, 0];
  },
});

const WikiTextStyle = TextStyle.extend({
  parseHTML() {
    return [
      ...(this.parent?.() || []),
      {
        tag: 'font[color], font[size]',
        consuming: false,
        getAttrs: element => {
          const color = element.getAttribute('color');
          const size = element.getAttribute('size');
          const mapped = {};
          if (color && !/url\(|expression\(|@import/i.test(color)) mapped.color = color;
          if (size && FONT_SIZE_LEGACY_MAP[size]) mapped.fontSize = FONT_SIZE_LEGACY_MAP[size];
          return Object.keys(mapped).length ? mapped : false;
        },
      },
    ];
  },
});

const SpoilerSummary = TiptapNode.create({
  name: 'spoilerSummary',
  content: 'inline*',
  defining: true,
  isolating: true,
  selectable: false,
  parseHTML() {
    return [{ tag: 'summary' }];
  },
  renderHTML() {
    return ['summary', 0];
  },
  addKeyboardShortcuts() {
    return {
      Enter: ({ editor }) => {
        const { $from } = editor.state.selection;
        if ($from.parent.type.name !== this.name) return false;
        const detailsDepth = $from.depth - 1;
        if (detailsDepth < 1 || $from.node(detailsDepth).type.name !== 'spoilerDetails') return false;
        const afterSummaryPos = $from.after($from.depth);
        if (afterSummaryPos < $from.end(detailsDepth)) {
          return editor.commands.focus(afterSummaryPos + 1);
        }
        return editor.commands.insertContentAt(afterSummaryPos, { type: 'paragraph' });
      },
    };
  },
});

const SpoilerDetails = TiptapNode.create({
  name: 'spoilerDetails',
  group: 'block',
  content: 'spoilerSummary block+',
  defining: true,
  addAttributes() {
    return {
      defaultOpen: {
        default: true,
        parseHTML: element => element.hasAttribute('open'),
        renderHTML: attrs => (attrs.defaultOpen ? { open: '' } : {}),
      },
    };
  },
  parseHTML() {
    return [{ tag: 'details' }];
  },
  renderHTML({ HTMLAttributes }) {
    return ['details', mergeAttributes({ class: 'ww-spoiler' }, HTMLAttributes), 0];
  },
  addNodeView() {
    return () => {
      const dom = document.createElement('details');
      dom.className = 'ww-spoiler';
      dom.open = true;
      dom.addEventListener('toggle', () => {
        if (!dom.open) dom.open = true;
      });
      return {
        dom,
        contentDOM: dom,
        ignoreMutation: mutation => mutation.type === 'attributes' && mutation.target === dom,
      };
    };
  },
});

function buildWikiImage(resolveAssetUrl) {
  return Image.extend({
    addAttributes() {
      return {
        src: {
          default: null,
          parseHTML: element => {
            const asset = normalizeAssetRef(element.getAttribute('data-asset') || element.getAttribute('src'));
            return asset || element.getAttribute('src') || null;
          },
          renderHTML: attrs => {
            const asset = normalizeAssetRef(attrs.asset || attrs.src);
            return { src: asset ? resolveAssetUrl(asset) : attrs.src || '' };
          },
        },
        asset: {
          default: null,
          parseHTML: element => normalizeAssetRef(element.getAttribute('data-asset') || element.getAttribute('src')) || null,
          renderHTML: attrs => (attrs.asset ? { 'data-asset': attrs.asset } : {}),
        },
        alt: {
          default: null,
          parseHTML: element => element.getAttribute('alt') || null,
          renderHTML: attrs => (attrs.alt ? { alt: attrs.alt } : {}),
        },
        title: {
          default: null,
          parseHTML: element => element.getAttribute('title') || null,
          renderHTML: attrs => (attrs.title ? { title: attrs.title } : {}),
        },
        widthStyle: {
          default: null,
          parseHTML: element => {
            const w = (element.style?.width || '').trim();
            return SAFE_WIDTH_RE.test(w) ? w : null;
          },
          renderHTML: attrs => (attrs.widthStyle && SAFE_WIDTH_RE.test(attrs.widthStyle) ? { style: `width:${attrs.widthStyle}` } : {}),
        },
      };
    },
    parseHTML() {
      return [{ tag: 'img[src]' }, { tag: 'img[data-asset]' }];
    },
    renderHTML({ HTMLAttributes }) {
      return ['img', HTMLAttributes];
    },
  });
}

const WikiTable = Table.extend({
  addAttributes() {
    return {
      ...this.parent?.(),
      style: {
        default: null,
        parseHTML: element => {
          const w = (element.style?.width || '').trim();
          return SAFE_WIDTH_RE.test(w) ? `width:${w}` : null;
        },
        renderHTML: attrs => (attrs.style ? { style: attrs.style } : {}),
      },
    };
  },
});

export function create(options = {}) {
  const resolveAssetUrl = typeof options.resolveAssetUrl === 'function' ? options.resolveAssetUrl : ref => ref;
  const WikiImage = buildWikiImage(resolveAssetUrl);

  const editor = new Editor({
    element: options.element,
    editable: options.editable !== false,
    content: options.content || '<p></p>',
    extensions: [
      StarterKit.configure({
        paragraph: false,
        heading: { levels: [2, 3, 4] },
        codeBlock: false,
        link: false,
      }),
      WikiParagraph,
      WikiCodeBlock.configure({
        enableTabIndentation: true,
        tabSize: 2,
      }),
      WikiLink.configure({
        openOnClick: false,
        autolink: true,
        linkOnPaste: true,
        HTMLAttributes: {
          target: null,
          rel: null,
          class: null,
        },
      }),
      WikiImage.configure({
        allowBase64: true,
        inline: false,
      }),
      WikiTable.configure({
        resizable: false,
        renderWrapper: false,
      }),
      TableRow,
      TableHeader,
      TableCell,
      SpoilerDetails,
      SpoilerSummary,
      WikiTextStyle,
      Color,
      FontSize,
      Placeholder.configure({
        placeholder: options.placeholder || '写下词条设定…（支持 ## 标题、- 列表、``` 代码块、[[ 链接）',
      }),
    ],
    editorProps: {
      attributes: {
        'aria-label': '可编辑词条正文',
        spellcheck: 'false',
      },
      handlePaste: (_view, event) => {
        const dt = event.clipboardData;
        if (!dt) return false;
        const imageItem = Array.from(dt.items || []).find(item => /^image\/(png|jpeg|webp|gif)$/.test(item.type));
        if (imageItem) {
          event.preventDefault();
          options.onImageFile?.(imageItem.getAsFile());
          return true;
        }
        return false;
      },
      handleDrop: (_view, event) => {
        const files = event.dataTransfer?.files;
        if (!files?.length) return false;
        const imgFile = Array.from(files).find(file => /^image\/(png|jpeg|webp|gif)$/.test(file.type));
        if (imgFile) {
          event.preventDefault();
          options.onImageFile?.(imgFile);
          return true;
        }
        return false;
      },
      handleKeyDown: (view, event) => {
        if (event.isComposing || event.keyCode === 229) return false;
        return options.onKeyDown ? Boolean(options.onKeyDown(view, event)) : false;
      },
      handleClick: (_view, _pos, event) => {
        const target = event.target;
        if (target instanceof HTMLImageElement) {
          options.onImageSelect?.(target);
        } else {
          options.onImageSelect?.(null);
        }
        return false;
      },
    },
    onUpdate: () => options.onUpdate?.(),
    onSelectionUpdate: () => options.onSelectionUpdate?.(),
    onTransaction: () => options.onTransaction?.(),
  });

  function findSelectedImagePos(imgEl) {
    if (!imgEl) return null;
    try {
      const pos = editor.view.posAtDOM(imgEl, 0);
      const nodeAtPos = editor.state.doc.nodeAt(pos);
      if (nodeAtPos?.type.name === 'image') return pos;
      const beforePos = Math.max(0, pos - 1);
      const nodeBefore = editor.state.doc.nodeAt(beforePos);
      if (nodeBefore?.type.name === 'image') return beforePos;
    } catch {
      return null;
    }
    return null;
  }

  function sealHistoryGroup() {
    editor.view.dispatch(closeHistory(editor.state.tr));
  }

  return {
    editor,
    setHTML(html) {
      const doc = createDocument(html || '<p></p>', editor.schema, editor.options.parseOptions, {
        errorOnInvalidContent: false,
      });
      const nextState = EditorState.create({
        doc,
        plugins: editor.state.plugins,
      });
      editor.view.updateState(nextState);
    },
    getHTML() {
      return editor.getHTML();
    },
    setEditable(flag) {
      editor.setEditable(Boolean(flag));
    },
    focus() {
      editor.commands.focus();
    },
    destroy() {
      editor.destroy();
    },
    isActive(name, attrs) {
      return editor.isActive(name, attrs);
    },
    canUndo() {
      return editor.can().undo();
    },
    canRedo() {
      return editor.can().redo();
    },
    getActiveBlock() {
      if (editor.isActive('heading', { level: 2 })) return 'h2';
      if (editor.isActive('heading', { level: 3 })) return 'h3';
      if (editor.isActive('blockquote')) return 'blockquote';
      return 'p';
    },
    getSelectionText() {
      const { from, to } = editor.state.selection;
      return editor.state.doc.textBetween(from, to, ' ');
    },
    getTableRect() {
      if (!editor.isActive('table')) return null;
      const { from } = editor.state.selection;
      let dom = editor.view.domAtPos(from).node;
      if (dom.nodeType === 3) dom = dom.parentElement;
      const table = dom?.closest?.('table');
      return table ? table.getBoundingClientRect() : null;
    },
    getWikiLinkTrigger() {
      const { state, view } = editor;
      const { selection } = state;
      if (!selection.empty) return null;
      const { $from } = selection;
      if ($from.parent.type.name === 'codeBlock') return null;
      if (editor.isActive('code') || editor.isActive('link')) return null;
      const nodeBefore = $from.nodeBefore;
      if (!nodeBefore || !nodeBefore.isText || !nodeBefore.text) return null;
      const text = nodeBefore.text;
      const nodeStart = $from.pos - text.length;

      const closedMatch = /\[\[([^\]\[\n]{1,100})\]\]$/.exec(text);
      if (closedMatch) {
        return {
          kind: 'closed',
          from: nodeStart + closedMatch.index,
          to: $from.pos,
          query: closedMatch[1].trim(),
        };
      }

      const openMatch = /\[\[([^\]\[\n]{0,60})$/.exec(text);
      if (!openMatch) return null;
      const coords = view.coordsAtPos($from.pos);
      return {
        kind: 'open',
        from: nodeStart + openMatch.index,
        to: $from.pos,
        query: openMatch[1],
        rect: {
          left: coords.left,
          right: coords.right,
          top: coords.top,
          bottom: coords.bottom,
          width: 0,
          height: Math.max(16, coords.bottom - coords.top),
        },
      };
    },
    replaceRangeWithWikiLink(from, to, { title, entryId = null, missing = false }) {
      sealHistoryGroup();
      const doc = editor.state.doc;
      const after = doc.textBetween(to, Math.min(to + 2, doc.content.size), '', '');
      let consumeRight = 0;
      if (after.startsWith(']]')) consumeRight = 2;
      else if (after.startsWith(']')) consumeRight = 1;

      const attrs = {
        href: '#',
        'data-entry': title,
        'data-entry-id': entryId || null,
        class: missing ? 'ww-missing-link' : null,
        title: missing ? '词条尚未创建，点击可立即新建' : null,
      };
      return editor
        .chain()
        .focus()
        .insertContentAt({ from, to: to + consumeRight }, [
          { type: 'text', text: title, marks: [{ type: 'link', attrs }] },
          { type: 'text', text: ' ' },
        ])
        .run();
    },
    exec(action, value) {
      if (!['undo', 'redo', 'color'].includes(action)) {
        sealHistoryGroup();
      }
      switch (action) {
        case 'bold':
          return editor.chain().focus().toggleBold().run();
        case 'italic':
          return editor.chain().focus().toggleItalic().run();
        case 'strike':
          return editor.chain().focus().toggleStrike().run();
        case 'underline':
          return editor.chain().focus().toggleUnderline().run();
        case 'code':
          return editor.chain().focus().toggleCode().run();
        case 'removeFormat':
          return editor.chain().focus().unsetAllMarks().clearNodes().run();
        case 'paragraph':
          return editor.chain().focus().setParagraph().run();
        case 'h2':
          return editor.chain().focus().toggleHeading({ level: 2 }).run();
        case 'h3':
          return editor.chain().focus().toggleHeading({ level: 3 }).run();
        case 'blockquote':
          return editor.chain().focus().toggleBlockquote().run();
        case 'color':
          return value ? editor.chain().focus().setColor(value).run() : editor.chain().focus().unsetColor().run();
        case 'fontSize':
          return value ? editor.chain().focus().setFontSize(value).run() : editor.chain().focus().unsetFontSize().run();
        case 'bulletList':
          return editor.chain().focus().toggleBulletList().run();
        case 'orderedList':
          return editor.chain().focus().toggleOrderedList().run();
        case 'codeBlock':
          return editor.chain().focus().toggleCodeBlock().run();
        case 'spoiler':
          return editor
            .chain()
            .focus()
            .insertContent([
              {
                type: 'spoilerDetails',
                attrs: { defaultOpen: true },
                content: [
                  { type: 'spoilerSummary', content: [{ type: 'text', text: '折叠设定（点击展开）' }] },
                  { type: 'paragraph', content: [{ type: 'text', text: '在这里写下折叠内容。' }] },
                ],
              },
              { type: 'paragraph' },
            ])
            .run();
        case 'hr':
          return editor.chain().focus().setHorizontalRule().run();
        case 'insertTable': {
          const rows = Math.max(1, Math.min(20, Number(value?.rows) || 3));
          const cols = Math.max(1, Math.min(10, Number(value?.cols) || 3));
          const withHeaderRow = value?.withHeaderRow !== false;
          return editor.chain().focus().insertTable({ rows, cols, withHeaderRow }).run();
        }
        case 'tableOp':
          switch (value) {
            case 'row-above':
              return editor.chain().focus().addRowBefore().run();
            case 'row-below':
              return editor.chain().focus().addRowAfter().run();
            case 'col-left':
              return editor.chain().focus().addColumnBefore().run();
            case 'col-right':
              return editor.chain().focus().addColumnAfter().run();
            case 'del-row':
              return editor.chain().focus().deleteRow().run();
            case 'del-col':
              return editor.chain().focus().deleteColumn().run();
            case 'del-table':
              return editor.chain().focus().deleteTable().run();
            default:
              return false;
          }
        case 'insertLink': {
          const label = escapeAttrText(value?.label || value?.target);
          if (!label) return false;
          if (value?.external) {
            return editor
              .chain()
              .focus()
              .insertContent([
                { type: 'text', text: label, marks: [{ type: 'link', attrs: { href: value.href } }] },
                { type: 'text', text: ' ' },
              ])
              .run();
          }
          return editor
            .chain()
            .focus()
            .insertContent([
              {
                type: 'text',
                text: label,
                marks: [
                  {
                    type: 'link',
                    attrs: {
                      href: '#',
                      'data-entry': value.target,
                      'data-entry-id': value.entryId || null,
                      class: value.missing ? 'ww-missing-link' : null,
                      title: value.missing ? '词条尚未创建，点击可立即新建' : null,
                    },
                  },
                ],
              },
              { type: 'text', text: ' ' },
            ])
            .run();
        }
        case 'insertImage': {
          const attrs = {
            src: value?.src || '',
            asset: value?.asset || null,
            alt: value?.alt || null,
          };
          return editor.chain().focus().setImage(attrs).run();
        }
        case 'updateImage': {
          const pos = findSelectedImagePos(value?.imgEl);
          if (pos === null) return false;
          if (value?.delete) {
            const node = editor.state.doc.nodeAt(pos);
            if (!node) return false;
            return editor.chain().focus().deleteRange({ from: pos, to: pos + node.nodeSize }).run();
          }
          const patch = {};
          if ('widthStyle' in value) patch.widthStyle = value.widthStyle || null;
          if ('alt' in value) patch.alt = value.alt || null;
          return editor.chain().focus().setNodeSelection(pos).updateAttributes('image', patch).run();
        }
        case 'undo':
          return editor.chain().focus().undo().run();
        case 'redo':
          return editor.chain().focus().redo().run();
        default:
          return false;
      }
    },
  };
}
