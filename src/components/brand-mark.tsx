import type { Branding } from "@/lib/branding";
import {
  BRAND_CYAN,
  BRAND_MARK_BODY,
  BRAND_MARK_STROKE,
  BRAND_MARK_TAIL,
  isVoceroName,
} from "@/lib/brand";
import { faviconHref, faviconInitial } from "@/lib/favicon";
import { cn } from "@/lib/utils";

/**
 * Lo que la marca necesita para dibujarse: el nombre, el acento y si hay
 * logo subido (el acento entra en la URL versionada del icono generado).
 */
export type BrandingMark = Pick<Branding, "name" | "accent" | "favicon">;

/**
 * El trazo de la marca: la "v" caligráfica con remate cian de vocerocrm.com.
 * El cuerpo hereda `currentColor`; píntalo con `text-brand` (o blanco sobre el
 * mosaico) y el remate sigue siendo cian.
 */
export function BrandMark({
  className,
  cyan = BRAND_CYAN,
}: {
  className?: string;
  cyan?: string;
}) {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" className={className}>
      <path
        d={BRAND_MARK_BODY}
        stroke="currentColor"
        strokeWidth={BRAND_MARK_STROKE}
        strokeLinecap="round"
        fill="none"
      />
      <path
        d={BRAND_MARK_TAIL}
        stroke={cyan}
        strokeWidth={BRAND_MARK_STROKE}
        strokeLinecap="round"
        fill="none"
      />
    </svg>
  );
}

/**
 * Mosaico cuadrado con degradado del acento: es el favicon en grande. Con un
 * logo subido lleva el logo (el MISMO archivo y la MISMA URL versionada que
 * la pestaña, así lo que se sube en Ajustes → Marca se ve en los dos sitios);
 * sin él, la "v" de Vocero o la inicial del nombre white-label.
 */
export function BrandTile({
  branding,
  className,
}: {
  branding: BrandingMark;
  className?: string;
}) {
  const isDefaultRecept = !branding.favicon && isVoceroName(branding.name);
  return (
    <span
      className={cn(
        isDefaultRecept
          ? "flex shrink-0 items-center justify-center overflow-hidden bg-transparent"
          : "brand-tile flex shrink-0 items-center justify-center overflow-hidden text-brand-fg",
        className
      )}
      aria-hidden
    >
      {branding.favicon ? (
        // Sin next/image a propósito: es un archivo de una ruta propia, ya
        // pequeño; pasarlo por el optimizador sería trabajo para no ahorrar.
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={faviconHref(branding)}
          alt=""
          className="h-full w-full object-contain"
        />
      ) : isDefaultRecept ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src="/brand/recept-pymia-icon.png"
          alt="Recept Pymia"
          className="h-full w-full object-contain"
        />
      ) : (
        <span className="font-bold leading-none">{faviconInitial(branding.name)}</span>
      )}
    </span>
  );
}

const TILE_SIZE = {
  md: "h-[30px] w-[30px] rounded-[9px] text-[15px]",
  lg: "h-[44px] w-[44px] rounded-[13px] text-[22px]",
} as const;

type BrandLogoSize = keyof typeof TILE_SIZE;

/**
 * La marca completa Recept Pymia (variante horizontal o vertical). Una instancia
 * rebautizada ve en su lugar el mosaico con la inicial y su nombre (white-label).
 */
export function BrandLogo({
  branding,
  size = "md",
  variant = "horizontal",
  className,
}: {
  branding: BrandingMark;
  size?: BrandLogoSize;
  variant?: "horizontal" | "vertical";
  className?: string;
}) {
  if (isVoceroName(branding.name) && !branding.favicon) {
    if (variant === "vertical") {
      return (
        <span className={cn("inline-flex items-center justify-center", className)}>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src="/brand/recept-pymia-vertical.png"
            alt="Recept Pymia"
            className="h-[116px] w-auto object-contain"
          />
        </span>
      );
    }
    return (
      <span className={cn("inline-flex min-w-0 items-center", className)}>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src="/brand/recept-pymia-horizontal.png"
          alt="Recept Pymia"
          className={cn("w-auto object-contain", size === "lg" ? "h-12" : "h-8")}
        />
      </span>
    );
  }
  return (
    <span className={cn("flex min-w-0 items-center gap-2.5", className)}>
      <BrandTile branding={branding} className={TILE_SIZE[size]} />
      <span
        className={cn(
          "truncate font-[750] leading-none tracking-tight",
          size === "lg" ? "text-[26px]" : "text-[17px]"
        )}
      >
        {branding.name}
      </span>
    </span>
  );
}
