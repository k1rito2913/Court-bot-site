import type { CSSProperties, ReactNode } from "react";
import { FONT_STACKS, partCss, typeCss, type LayoutElement } from "@court/core/sheet-layout";
import { DocumentMeta } from "./DocumentMeta";

// Содержимое одного элемента своего шаблона листа. Общее для редактора в панели и итогового листа на сайте,
// поэтому всё оформление задано прямо здесь, без классов приложения: так обе стороны рисуют одинаково.
export type LayerSigner = { name: string; position: string; signatureImage?: string | null; signatureText?: string };

export type SheetLayerData = {
  title: string;
  caseNumber?: string;
  documentCode?: string;
  // Дата уже в виде текста.
  date: string;
  stateName: string;
  signers: LayerSigner[];
  sealSrc: string;
  goldSeal?: boolean;
  // Адрес картинки из шаблона: встроенные лежат на сайте, загруженные хранятся в самом шаблоне.
  asset: (src: string) => string;
  // Текст документа для этой страницы.
  body?: ReactNode;
  // Только оформление: без названия, текста, дат и подписей.
  backgroundOnly?: boolean;
  // Редактор: пустые элементы видны как заготовки.
  editing?: boolean;
};

const START_END = { left: "flex-start", center: "center", right: "flex-end", justify: "space-between" } as const;
const VERTICAL = { top: "flex-start", middle: "center", bottom: "flex-end", between: "space-between" } as const;
const FILL: CSSProperties = { width: "100%", height: "100%", boxSizing: "border-box" };
const CONTAIN: CSSProperties = { ...FILL, display: "block", objectFit: "contain" };

// Блок: внутренние отступы, фон и обводка.
function boxStyle(el: LayoutElement): CSSProperties {
  const [top, right, bottom, left] = el.padding;
  return {
    ...FILL,
    padding: `${top}px ${right}px ${bottom}px ${left}px`,
    ...(el.bg ? { background: el.bg } : {}),
    ...(el.border ? { border: `${el.borderWidth}px solid ${el.borderColor}` } : {}),
  };
}

function textStyle(el: LayoutElement): CSSProperties {
  return {
    ...boxStyle(el),
    ...(typeCss(el) as CSSProperties),
    display: "flex",
    flexDirection: "column",
    justifyContent: VERTICAL[el.valign],
    whiteSpace: el.wrap === "nowrap" ? "pre" : "pre-wrap",
    ...(el.wrap === "balance" || el.wrap === "pretty" ? ({ textWrap: el.wrap } as CSSProperties) : {}),
    overflowWrap: "anywhere",
    wordBreak: "break-word",
  };
}

function Blank({ label }: { label: string }) {
  return (
    <div
      style={{
        ...FILL,
        display: "grid",
        placeItems: "center",
        border: "1px dashed #b9b9b5",
        color: "#8a8a88",
        fontSize: 12,
        textAlign: "center",
        overflow: "hidden",
      }}
    >
      {label}
    </div>
  );
}

function Signature({ signer, size, color, font = FONT_STACKS["Marck Script"] }: { signer: LayerSigner | undefined; size: number; color: string; font?: string }) {
  const text = signer?.signatureText?.trim();
  return (
    <span
      style={{
        display: "inline-block",
        maxWidth: "100%",
        fontFamily: font,
        fontWeight: 400,
        fontStyle: "normal",
        fontSize: size,
        lineHeight: 1.15,
        letterSpacing: "0.01em",
        textTransform: "none",
        color: text ? color : "#cbd5e1",
        overflowWrap: "anywhere",
      }}
    >
      {text || "подпись"}
    </span>
  );
}

// Внешние отступы: содержимое вместе с фоном и обводкой отступает от рамки элемента внутрь.
export function SheetLayer(props: { element: LayoutElement; data: SheetLayerData }) {
  const [top, right, bottom, left] = props.element.margin;
  if (!top && !right && !bottom && !left) return <LayerContent {...props} />;
  return (
    <div style={{ ...FILL, padding: `${top}px ${right}px ${bottom}px ${left}px` }}>
      <LayerContent {...props} />
    </div>
  );
}

function LayerContent({ element: el, data }: { element: LayoutElement; data: SheetLayerData }) {
  const quiet = Boolean(data.backgroundOnly);

  switch (el.kind) {
    case "spacer":
      // Отступ на листе не виден: он только держит место, куда не заходит текст документа.
      return data.editing ? <Blank label="Отступ" /> : <div style={FILL} />;
    case "text":
      return (
        <div style={textStyle(el)}>
          <div>{el.text}</div>
        </div>
      );
    case "state":
      return (
        <div style={textStyle(el)}>
          <div>{data.stateName}</div>
        </div>
      );
    case "title":
      return <div style={textStyle(el)}>{!quiet && <div>{data.title}</div>}</div>;
    case "date":
      return <div style={textStyle(el)}>{!quiet && <div>{data.date}</div>}</div>;
    case "meta": {
      return (
        <div style={textStyle(el)}>
          {!quiet && <DocumentMeta caseNumber={data.caseNumber} documentCode={data.documentCode} date={data.date} />}
        </div>
      );
    }
    case "body":
      return <div style={boxStyle(el)}>{!quiet && data.body}</div>;
    case "signers": {
      // Имя, должность и подпись оформляются и скрываются отдельно; блок задаёт только их расстановку.
      const list = data.signers.length ? data.signers : [{ name: "", position: "" }];
      const row = el.direction === "row";
      const k = el.signerSignature.fontSize / 30;
      const signatureCss = partCss(el.signerSignature) as CSSProperties;
      return (
        <div
          style={{
            ...boxStyle(el),
            display: "flex",
            flexDirection: el.direction,
            gap: el.gap,
            justifyContent: row ? START_END[el.align] : VERTICAL[el.valign],
            alignItems: row ? (el.valign === "between" ? "stretch" : VERTICAL[el.valign]) : "stretch",
            overflowWrap: "anywhere",
          }}
        >
          {!quiet &&
            list.map((signer, index) => (
              <div key={index} style={{ display: "flex", flexDirection: "column", alignItems: "stretch", minWidth: 0 }}>
                {el.signerName.show && <div style={partCss(el.signerName) as CSSProperties}>{signer.name || "Подписант"}</div>}
                {el.signerPosition.show && <div style={partCss(el.signerPosition) as CSSProperties}>{signer.position || "Должность"}</div>}
                {el.signerSignature.show &&
                  (signer.signatureImage ? (
                    <div style={{ padding: signatureCss.padding, textAlign: signatureCss.textAlign, lineHeight: 0 }}>
                      <img src={signer.signatureImage} alt={`Подпись: ${signer.name || "подписант"}`} style={{ display: "inline-block", maxHeight: 56 * k, maxWidth: `min(100%, ${224 * k}px)`, objectFit: "contain" }} />
                    </div>
                  ) : (
                    <div style={{ ...signatureCss, textTransform: "none", ...(signer.signatureText?.trim() ? {} : { color: "#cbd5e1" }) }}>{signer.signatureText?.trim() || "подпись"}</div>
                  ))}
              </div>
            ))}
        </div>
      );
    }
    case "signature": {
      const signer = data.signers[0];
      if (quiet) return <div style={FILL} />;
      if (signer?.signatureImage) return <img src={signer.signatureImage} alt={`Подпись: ${signer.name || "подписант"}`} style={CONTAIN} />;
      return (
        <div style={{ ...FILL, display: "flex", alignItems: "center", justifyContent: START_END[el.align === "justify" ? "center" : el.align], textAlign: el.align === "justify" ? "center" : el.align }}>
          <Signature signer={signer} size={el.fontSize} color={el.color} font={FONT_STACKS[el.font]} />
        </div>
      );
    }
    case "seal": {
      const src = data.sealSrc;
      if (!data.goldSeal) return <img src={src} alt="Печать" style={CONTAIN} />;
      const size = Math.max(8, Math.min(el.w, el.h - 22) - 14);
      return (
        <div style={{ ...FILL, display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center" }}>
          <div
            style={{
              borderRadius: 999,
              padding: 4,
              background: "radial-gradient(circle at 30% 25%,#fff1c4,#d4b056 42%,#8a6418 100%)",
              boxShadow: "0 0 0 3px #7c5a16",
            }}
          >
            <img src={src} alt="Печать" style={{ display: "block", width: size, height: size, objectFit: "contain", borderRadius: 999, background: "#fff" }} />
          </div>
          <div style={{ marginTop: 7, color: "#8a6418", fontSize: 9, fontWeight: 800, letterSpacing: ".18em", textTransform: "uppercase" }}>Достопочтенный</div>
        </div>
      );
    }
    case "image":
      if (!el.src) return data.editing ? <Blank label="Изображение" /> : <div style={FILL} />;
      return <img src={data.asset(el.src)} alt="" style={CONTAIN} />;
    case "shape":
      return (
        <div
          style={{
            ...FILL,
            background: el.fill,
            borderRadius: el.shape === "ellipse" ? "50%" : 0,
            ...(el.border ? { border: `${el.borderWidth}px solid ${el.borderColor}` } : {}),
          }}
        />
      );
  }
}
