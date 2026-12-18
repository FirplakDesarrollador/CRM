import { describe, expect, it } from "vitest";
import { calculatePdfItemRow, calculatePdfTotals, extractReferenceFromDescription } from "@/lib/pdfGenerator";

describe("Referencia y montos del PDF de cotización (FIR-71)", () => {
    const items = [
        { producto_id: null, cantidad: 2, precio_unitario: 119167, discount_pct: 0, subtotal: 238334, descripcion_linea: "BGCJDP04MB-SET DESAGUE PUSH + SIFON EN P 36CM NEGRO MATE " },
        { producto_id: null, cantidad: 2, precio_unitario: 1381264, discount_pct: 5, subtotal: 2624401.6, descripcion_linea: "VBAN13-0790-000-0100-COMBO LAVAMANOS OSLO + MUEBLE GODAI PISO 79x48cm + CUBO CAJÓN 79 TAURI" },
    ];

    it("saca la referencia del prefijo de la descripción cuando la línea no tiene producto enlazado", () => {
        const r1 = calculatePdfItemRow(items[0]);
        expect(r1.referencia).toBe("BGCJDP04MB");
        expect(r1.descripcion).toBe("SET DESAGUE PUSH + SIFON EN P 36CM NEGRO MATE");

        const r2 = calculatePdfItemRow(items[1]);
        expect(r2.referencia).toBe("VBAN13-0790-000-0100");
        expect(r2.descripcion).toBe("COMBO LAVAMANOS OSLO + MUEBLE GODAI PISO 79x48cm + CUBO CAJÓN 79 TAURI");
    });

    it("saca la referencia del final de la descripción y no inventa códigos", () => {
        expect(extractReferenceFromDescription("SET DESAGUE PUSH + SIFON EN P 36CM NEGRO MATE BGCJDP04MB")).toEqual({
            referencia: "BGCJDP04MB",
            descripcion: "SET DESAGUE PUSH + SIFON EN P 36CM NEGRO MATE",
        });
        expect(extractReferenceFromDescription("FLETE")).toEqual({ referencia: null, descripcion: "FLETE" });
        expect(extractReferenceFromDescription("BAGNO - PRODUCTO MANUAL")).toEqual({ referencia: null, descripcion: "BAGNO - PRODUCTO MANUAL" });
    });

    it("usa el número de artículo de SAP y lo quita de la descripción si viene repetido", () => {
        const row = calculatePdfItemRow({
            producto_id: "591c7818-8ac9-462f-aa3b-d2b7a926fbc1",
            numero_articulo: "VBAN13-0654-000-0100",
            descripcion_linea: "VBAN13-0654-000-0100 KIT GODAI",
            cantidad: 1,
            precio_unitario: 100,
            subtotal: 100,
        });
        expect(row.referencia).toBe("VBAN13-0654-000-0100");
        expect(row.descripcion).toBe("KIT GODAI");
    });

    it("no muestra un UUID como referencia", () => {
        const row = calculatePdfItemRow({
            producto_id: "591c7818-8ac9-462f-aa3b-d2b7a926fbc1",
            descripcion_linea: "PRODUCTO SIN CÓDIGO",
            cantidad: 1,
            precio_unitario: 100,
            subtotal: 100,
        });
        expect(row.referencia).toBe("N/A");
    });

    it("expone el subtotal bruto de cada línea y el resumen cuadra con la suma de líneas netas", () => {
        expect(calculatePdfItemRow(items[0]).lineGross).toBe(238334);
        expect(calculatePdfItemRow(items[1]).lineGross).toBe(2762528);

        const totals = calculatePdfTotals(items, { currency_id: "COP" });
        expect(totals.subtotalBruto).toBe(3000862);
        expect(totals.descuentoTotal).toBeCloseTo(138126.4, 2);
        expect(totals.subtotal).toBeCloseTo(items[0].subtotal + items[1].subtotal, 2);
        expect(Math.round(totals.subtotal)).toBe(2862736);
        expect(Math.round(totals.iva)).toBe(543920);
        expect(Math.round(totals.granTotal)).toBe(3406655);
    });
});
