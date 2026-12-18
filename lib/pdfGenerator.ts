import { saveAs } from 'file-saver';
import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';
import { format } from 'date-fns';
import { formatQuoteAdvisorEmailLine } from './corporateEmail';
import { FIRPLAK_LOGO_BASE64 } from './firplakLogoBase64';

export interface PdfItemRowData {
    referencia: string;
    cantidad: string;
    descripcion: string;
    unitPrice: number;
    discountPct: number;
    /** Precio unitario x cantidad, antes de descuento. */
    lineGross: number;
    /** Valor neto de la línea (después de descuento, sin IVA). */
    lineTotal: number;
}

export interface PdfTotalsData {
    subtotalBruto: number;
    descuentoTotal: number;
    subtotal: number;
    iva: number;
    granTotal: number;
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function isUsableReference(value: unknown): value is string {
    if (typeof value !== 'string' && typeof value !== 'number') return false;
    const v = String(value).trim();
    if (!v || v.toUpperCase() === 'N/A' || v.toLowerCase() === 'null' || v.toLowerCase() === 'undefined') return false;
    // Un UUID interno (producto_id) no es una referencia que el cliente pueda leer.
    if (UUID_RE.test(v)) return false;
    return true;
}

function isCodeSegment(segment: string): boolean {
    return /^[A-Z0-9./]+$/i.test(segment) && /\d/.test(segment);
}

function escapeRegExp(value: string): string {
    return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Cuando la línea no tiene producto enlazado (producto_id nulo) el código suele venir
 * escrito dentro de la descripción, al inicio ("VBAN13-0790-000-0100-COMBO ...",
 * "BGCJDP04MB-SET ...") o al final ("... NEGRO MATE BGCJDP04MB").
 * Devuelve el código y la descripción sin ese código para que no salga repetido.
 */
export function extractReferenceFromDescription(description: string): { referencia: string | null; descripcion: string } {
    const text = (description || '').trim();
    if (!text) return { referencia: null, descripcion: text };

    // Prefijo: primer bloque sin espacios, separado por guiones.
    const prefix = text.match(/^(\S+)([\s\S]*)$/);
    if (prefix) {
        const token = prefix[1];
        const parts = token.split('-');
        const codeParts: string[] = [];
        for (const part of parts) {
            if (isCodeSegment(part)) codeParts.push(part);
            else break;
        }
        const code = codeParts.join('-');
        if (codeParts.length > 0 && code.replace(/[^A-Z0-9]/gi, '').length >= 5) {
            const remainderInToken = parts.slice(codeParts.length).join('-');
            const rest = (remainderInToken + ' ' + prefix[2]).replace(/\s+/g, ' ').trim();
            return { referencia: code, descripcion: rest || text };
        }
    }

    // Sufijo: último bloque sin espacios.
    const suffix = text.match(/^([\s\S]*\S)\s+(\S+)$/);
    if (suffix) {
        const token = suffix[2].replace(/[.,;:]+$/, '');
        const parts = token.split('-');
        if (parts.every(isCodeSegment) && token.replace(/[^A-Z0-9]/gi, '').length >= 5) {
            return { referencia: token, descripcion: suffix[1].trim() };
        }
    }

    return { referencia: null, descripcion: text };
}

function stripReference(description: string, referencia: string): string {
    const ref = escapeRegExp(referencia.trim());
    let text = description.trim();
    text = text.replace(new RegExp('^' + ref + '\\s*[-–:]?\\s*', 'i'), '');
    text = text.replace(new RegExp('\\s+' + ref + '\\s*$', 'i'), '');
    return text.trim() || description.trim();
}

export function calculatePdfItemRow(item: any): PdfItemRowData {
    const qty = Number(item?.cantidad) || 1;
    const discountPct = Number(item?.discount_pct) || 0;
    const unitPrice = Number(item?.precio_unitario) || 0;
    const lineTotal = item?.subtotal !== undefined && item?.subtotal !== null
        ? Number(item.subtotal)
        : unitPrice * qty * (1 - discountPct / 100);
    const lineGross = unitPrice * qty;

    const rawDescription = String(item?.descripcion_linea || 'Artículo').trim();
    let referencia = '';
    let descripcion = rawDescription;

    if (isUsableReference(item?.numero_articulo)) {
        referencia = String(item.numero_articulo).trim();
        descripcion = stripReference(rawDescription, referencia);
    } else if (isUsableReference(item?.producto_id)) {
        referencia = String(item.producto_id).trim();
        descripcion = stripReference(rawDescription, referencia);
    } else {
        const extracted = extractReferenceFromDescription(rawDescription);
        referencia = extracted.referencia || 'N/A';
        descripcion = extracted.descripcion;
    }

    return {
        referencia,
        cantidad: qty.toString(),
        descripcion,
        unitPrice,
        discountPct,
        lineGross,
        lineTotal,
    };
}

export function calculatePdfTotals(items: any[], quote: any): PdfTotalsData {
    const isExport = quote?.currency_id === 'USD';

    let subtotalBruto = 0;
    let subtotal = 0;

    if (items && items.length > 0) {
        for (const item of items) {
            const row = calculatePdfItemRow(item);
            const qty = Number(item?.cantidad) || 1;
            const unitPrice = Number(item?.precio_unitario) || 0;
            subtotalBruto += unitPrice * qty;
            subtotal += row.lineTotal;
        }
    } else {
        subtotal = Number(quote?.total_amount) || 0;
        subtotalBruto = subtotal;
    }

    const descuentoTotal = Math.max(0, subtotalBruto - subtotal);
    const iva = isExport ? 0 : subtotal * 0.19;
    const granTotal = subtotal + iva;

    return { subtotalBruto, descuentoTotal, subtotal, iva, granTotal };
}

export async function buildQuotePdfDoc(
    quote: any,
    items: any[],
    account: any,
    opportunity: any,
    advisorName?: string,
    advisorEmail?: string
): Promise<jsPDF> {
    const doc = new jsPDF('p', 'pt', 'a4');

    // Paleta de Colores Corporativa Firplak
    const primaryNavy: [number, number, number] = [30, 58, 76];    // #1E3A4C
    const secondaryBlue: [number, number, number] = [43, 88, 118]; // #2B5876
    const textDark: [number, number, number] = [15, 23, 42];       // #0F172A
    const textMuted: [number, number, number] = [100, 116, 139];   // #64748B
    const borderLight: [number, number, number] = [226, 232, 240]; // #E2E8F0
    const bgLight: [number, number, number] = [248, 250, 252];     // #F8FAFC
    const bgHeader: [number, number, number] = [241, 245, 249];    // #F1F5F9

    const margin = 28;
    const pageWidth = doc.internal.pageSize.getWidth();
    const pageHeight = doc.internal.pageSize.getHeight();
    const contentWidth = pageWidth - margin * 2;
    let y = margin;

    // ─────────────────────────────────────────────────────────────
    // 1. ENCABEZADO CON LOGO OFICIAL
    // ─────────────────────────────────────────────────────────────
    try {
        // Logo oficial Firplak (PNG alta resolución aspect ratio ~2.745)
        doc.addImage('data:image/png;base64,' + FIRPLAK_LOGO_BASE64, 'PNG', margin, y, 115, 42);
    } catch (e) {
        console.warn('No se pudo cargar el logo PNG:', e);
        doc.setFontSize(16);
        doc.setFont('helvetica', 'bold');
        doc.setTextColor(...primaryNavy);
        doc.text('FIRPLAK', margin, y + 20);
        doc.setFontSize(8);
        doc.setFont('helvetica', 'normal');
        doc.setTextColor(...textMuted);
        doc.text('inspirando hogares', margin, y + 32);
    }

    // Título Central
    const centerX = pageWidth / 2 + 5;
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(11);
    doc.setTextColor(...primaryNavy);
    doc.text('FORMATO DE COTIZACIÓN Y/O PEDIDO', centerX, y + 14, { align: 'center' });
    
    doc.setFontSize(9);
    doc.setFont('helvetica', 'bold');
    doc.setTextColor(...secondaryBlue);
    doc.text('BAÑOS, COCINAS Y ROPAS', centerX, y + 27, { align: 'center' });
    
    doc.setFontSize(8);
    doc.setFont('helvetica', 'normal');
    doc.setTextColor(...textMuted);
    doc.text('NIT 890.927.404-0', centerX, y + 39, { align: 'center' });

    // Tarjeta Derecha de Metadatos del Documento
    const metaCardW = 120;
    const metaCardH = 46;
    const metaCardX = pageWidth - margin - metaCardW;
    
    doc.setFillColor(...bgLight);
    doc.setDrawColor(...borderLight);
    doc.setLineWidth(0.75);
    doc.roundedRect(metaCardX, y - 2, metaCardW, metaCardH, 3, 3, 'FD');

    doc.setFontSize(7);
    doc.setFont('helvetica', 'bold');
    doc.setTextColor(...textMuted);
    doc.text('NÚMERO DE COTIZACIÓN', metaCardX + 8, y + 9);

    doc.setFontSize(10);
    doc.setFont('helvetica', 'bold');
    doc.setTextColor(...primaryNavy);
    const quoteNum = quote?.numero_cotizacion || 'COT-BORRADOR';
    doc.text(quoteNum, metaCardX + 8, y + 22);

    doc.setFontSize(7.5);
    doc.setFont('helvetica', 'normal');
    doc.setTextColor(...textDark);
    doc.text(`Fecha: ${format(new Date(), "dd/MM/yyyy")}`, metaCardX + 8, y + 33);
    doc.setTextColor(...textMuted);
    doc.text(`Doc: F-V-29  |  V. 04`, metaCardX + 8, y + 42);

    y += 50;

    // Línea divisoria decorativa de marca
    doc.setDrawColor(...primaryNavy);
    doc.setLineWidth(1.5);
    doc.line(margin, y, pageWidth - margin, y);
    y += 8;

    // ─────────────────────────────────────────────────────────────
    // 2. INFORMACIÓN DEL CLIENTE Y DESPACHO (TARJETAS EN 2 COLUMNAS)
    // ─────────────────────────────────────────────────────────────
    const cardGap = 10;
    const cardW = (contentWidth - cardGap) / 2;
    const cardH = 78;
    const cardLeftX = margin;
    const cardRightX = margin + cardW + cardGap;

    // --- Tarjeta Izquierda: Datos del Cliente ---
    doc.setFillColor(...bgLight);
    doc.setDrawColor(...borderLight);
    doc.setLineWidth(0.75);
    doc.roundedRect(cardLeftX, y, cardW, cardH, 3, 3, 'FD');

    // Franja de título
    doc.setFillColor(...bgHeader);
    doc.rect(cardLeftX, y, cardW, 14, 'F');
    doc.setFontSize(7.5);
    doc.setFont('helvetica', 'bold');
    doc.setTextColor(...primaryNavy);
    doc.text('INFORMACIÓN DEL CLIENTE', cardLeftX + 6, y + 10);

    // Contenido Cliente
    const cPad = cardLeftX + 6;
    let cy = y + 24;
    doc.setFontSize(7);
    doc.setFont('helvetica', 'bold');
    doc.setTextColor(...textMuted);
    doc.text('RAZÓN SOCIAL:', cPad, cy);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8);
    doc.setTextColor(...textDark);
    const clientName = (account?.nombre || 'Sin cliente asignado').substring(0, 38);
    doc.text(clientName, cPad + 60, cy);

    cy += 12;
    doc.setFontSize(7);
    doc.setFont('helvetica', 'bold');
    doc.setTextColor(...textMuted);
    doc.text('NIT / C.C.:', cPad, cy);
    doc.setFont('helvetica', 'normal');
    doc.setTextColor(...textDark);
    doc.text(account?.nit_base || account?.nit || 'N/A', cPad + 60, cy);

    cy += 12;
    doc.setFont('helvetica', 'bold');
    doc.setTextColor(...textMuted);
    doc.text('CLIENTE FINAL:', cPad, cy);
    doc.setFont('helvetica', 'normal');
    doc.setTextColor(...textDark);
    const finalClient = quote?.cliente_final 
        ? `${quote.cliente_final}${quote.nit_cliente_final ? ` (NIT: ${quote.nit_cliente_final})` : ''}`
        : 'Mismo cliente';
    doc.text(finalClient.substring(0, 36), cPad + 60, cy);

    cy += 12;
    doc.setFont('helvetica', 'bold');
    doc.setTextColor(...textMuted);
    doc.text('TEL / CONTACTO:', cPad, cy);
    doc.setFont('helvetica', 'normal');
    doc.setTextColor(...textDark);
    doc.text(account?.telefono || 'N/A', cPad + 60, cy);

    cy += 12;
    doc.setFont('helvetica', 'bold');
    doc.setTextColor(...textMuted);
    doc.text('EMAIL / FACT.:', cPad, cy);
    doc.setFont('helvetica', 'normal');
    doc.setTextColor(...textDark);
    doc.text((account?.email || quote?.email_contacto || 'N/A').substring(0, 36), cPad + 60, cy);

    // --- Tarjeta Derecha: Despacho y Condiciones ---
    doc.setFillColor(...bgLight);
    doc.setDrawColor(...borderLight);
    doc.setLineWidth(0.75);
    doc.roundedRect(cardRightX, y, cardW, cardH, 3, 3, 'FD');

    // Franja de título
    doc.setFillColor(...bgHeader);
    doc.rect(cardRightX, y, cardW, 14, 'F');
    doc.setFontSize(7.5);
    doc.setFont('helvetica', 'bold');
    doc.setTextColor(...primaryNavy);
    doc.text('DESPACHO Y CONDICIONES COMERCIALES', cardRightX + 6, y + 10);

    const rPad = cardRightX + 6;
    let ry = y + 24;
    doc.setFontSize(7);
    doc.setFont('helvetica', 'bold');
    doc.setTextColor(...textMuted);
    doc.text('DIR. ENTREGA:', rPad, ry);
    doc.setFont('helvetica', 'normal');
    doc.setTextColor(...textDark);
    doc.text((account?.direccion || 'N/A').substring(0, 38), rPad + 62, ry);

    ry += 12;
    doc.setFont('helvetica', 'bold');
    doc.setTextColor(...textMuted);
    doc.text('CIUDAD PROD.:', rPad, ry);
    doc.setFont('helvetica', 'normal');
    doc.setTextColor(...textDark);
    doc.text(account?.ciudad || 'N/A', rPad + 62, ry);

    ry += 12;
    doc.setFont('helvetica', 'bold');
    doc.setTextColor(...textMuted);
    doc.text('DIR. FACTURA:', rPad, ry);
    doc.setFont('helvetica', 'normal');
    doc.setTextColor(...textDark);
    const invoiceDir = quote?.direccion_envio_factura || account?.direccion || 'Misma dirección';
    const invoiceType = quote?.dir_envio_factura_tipo ? ` (${quote.dir_envio_factura_tipo})` : '';
    doc.text(`${invoiceDir.substring(0, 30)}${invoiceType}`, rPad + 62, ry);

    ry += 12;
    doc.setFont('helvetica', 'bold');
    doc.setTextColor(...textMuted);
    doc.text('CANAL / LISTA:', rPad, ry);
    doc.setFont('helvetica', 'normal');
    doc.setTextColor(...textDark);
    doc.text(`${account?.canal_id || 'PROPIO'} • PVP Sin IVA`, rPad + 62, ry);

    ry += 12;
    doc.setFont('helvetica', 'bold');
    doc.setTextColor(...textMuted);
    doc.text('CIERRE FACT.:', rPad, ry);
    doc.setFont('helvetica', 'normal');
    doc.setTextColor(...textDark);
    doc.text(`${quote?.cierre_facturacion ? 'SÍ' : 'NO'}${quote?.fecha_facturacion ? ` (${quote.fecha_facturacion})` : ''}`, rPad + 62, ry);

    y += cardH + 8;

    // ─────────────────────────────────────────────────────────────
    // 3. CONTACTOS Y LOGÍSTICA DE ENTREGA (TARJETA HORIZONTAL)
    // ─────────────────────────────────────────────────────────────
    const specH = 46;
    doc.setFillColor(...bgLight);
    doc.setDrawColor(...borderLight);
    doc.setLineWidth(0.75);
    doc.roundedRect(margin, y, contentWidth, specH, 3, 3, 'FD');

    // Franja de título
    doc.setFillColor(...bgHeader);
    doc.rect(margin, y, contentWidth, 13, 'F');
    doc.setFontSize(7.5);
    doc.setFont('helvetica', 'bold');
    doc.setTextColor(...primaryNavy);
    doc.text('CONTACTOS DEL CLIENTE Y LOGÍSTICA DE ENTREGA', margin + 6, y + 9.5);

    // 4 Columnas internas
    const colW = contentWidth / 4;
    const sy = y + 21;
    
    // Col 1: Contacto Compras
    doc.setFontSize(6.5);
    doc.setFont('helvetica', 'bold');
    doc.setTextColor(...textMuted);
    doc.text('VENTAS / COMPRAS', margin + 6, sy);
    doc.setFontSize(7);
    doc.setFont('helvetica', 'normal');
    doc.setTextColor(...textDark);
    doc.text((quote?.contacto_ventas || account?.nombre || '-').substring(0, 22), margin + 6, sy + 10);
    doc.setTextColor(...textMuted);
    doc.text(`Tel: ${account?.telefono || '-'}`, margin + 6, sy + 19);

    // Col 2: Logística / Tesorería
    const col2X = margin + colW;
    doc.setFontSize(6.5);
    doc.setFont('helvetica', 'bold');
    doc.setTextColor(...textMuted);
    doc.text('LOGÍSTICA / TESORERÍA', col2X, sy);
    doc.setFontSize(7);
    doc.setFont('helvetica', 'normal');
    doc.setTextColor(...textDark);
    doc.text(`Log: ${(quote?.contacto_logistico || '-').substring(0, 18)}`, col2X, sy + 10);
    doc.text(`Tes: ${(quote?.contacto_tesoreria || '-').substring(0, 18)}`, col2X, sy + 19);

    // Col 3: Especificación Hidromasaje & Acceso
    const col3X = margin + colW * 2;
    doc.setFontSize(6.5);
    doc.setFont('helvetica', 'bold');
    doc.setTextColor(...textMuted);
    doc.text('SUBIDA HIDROMASAJE & ACCESO', col3X, sy);
    doc.setFontSize(7);
    doc.setFont('helvetica', 'normal');
    doc.setTextColor(...textDark);
    const subidaTxt = quote?.servicio_subida_hidromasaje ? 'Servicio Subida: SÍ' : 'Servicio Subida: NO';
    const accesoTxt = `Piso: ${quote?.piso_entrega || '-'} • ${quote?.tiene_escaleras ? 'Escaleras' : 'Ascensor'}`;
    doc.text(subidaTxt, col3X, sy + 10);
    doc.text(accesoTxt, col3X, sy + 19);

    // Col 4: Tipo de Entrega
    const col4X = margin + colW * 3;
    doc.setFontSize(6.5);
    doc.setFont('helvetica', 'bold');
    doc.setTextColor(...textMuted);
    doc.text('TIPO DE ENTREGA', col4X, sy);
    doc.setFontSize(7);
    doc.setFont('helvetica', 'normal');
    doc.setTextColor(...textDark);
    const entregaTxt = quote?.entrega_en_obra 
        ? 'Entrega en Obra' 
        : quote?.bodega_externa 
            ? 'Bodega Externa' 
            : 'Bodega Firplak';
    const muestraTxt = `Muestra: ${quote?.es_muestra ? 'SÍ' : 'NO'}`;
    doc.text(entregaTxt, col4X, sy + 10);
    doc.text(muestraTxt, col4X, sy + 19);

    y += specH + 8;

    // ─────────────────────────────────────────────────────────────
    // 4. TABLA DE ÍTEMS / PRODUCTOS
    // ─────────────────────────────────────────────────────────────
    const isUSD = quote?.currency_id === 'USD';
    const currencyFormatter = new Intl.NumberFormat(isUSD ? 'en-US' : 'es-CO', {
        minimumFractionDigits: 0,
        maximumFractionDigits: 0,
    });

    const lineRows = items.map((item) => calculatePdfItemRow(item));
    const tableData = lineRows.map((row, idx) => {
        return [
            (idx + 1).toString(),
            row.referencia,
            row.descripcion,
            row.cantidad,
            currencyFormatter.format(row.unitPrice),
            currencyFormatter.format(row.lineGross),
            row.discountPct > 0 ? `${row.discountPct}%` : '0%',
            currencyFormatter.format(row.lineTotal),
        ];
    });

    autoTable(doc, {
        startY: y,
        head: [['#', 'REFERENCIA', 'DESCRIPCIÓN DEL PRODUCTO', 'CANT.', 'PRECIO UNIT.', 'SUBTOTAL BRUTO', 'DTO %', 'VALOR TOTAL']],
        body: tableData,
        foot: items.length > 0 ? [[
            '',
            '',
            'TOTAL LÍNEAS (SIN IVA)',
            '',
            '',
            currencyFormatter.format(lineRows.reduce((acc, row) => acc + row.lineGross, 0)),
            '',
            currencyFormatter.format(lineRows.reduce((acc, row) => acc + row.lineTotal, 0)),
        ]] : undefined,
        showFoot: 'lastPage',
        theme: 'striped',
        headStyles: {
            fillColor: primaryNavy,
            textColor: [255, 255, 255],
            fontStyle: 'bold',
            fontSize: 7,
            cellPadding: 4,
            halign: 'center',
            valign: 'middle',
        },
        bodyStyles: {
            fontSize: 7.5,
            cellPadding: 3.5,
            textColor: textDark,
            lineColor: borderLight,
            lineWidth: 0.5,
            valign: 'middle',
        },
        footStyles: {
            fillColor: bgHeader,
            textColor: primaryNavy,
            fontStyle: 'bold',
            fontSize: 7.5,
            cellPadding: 3.5,
            lineColor: borderLight,
            lineWidth: 0.5,
        },
        alternateRowStyles: {
            fillColor: [250, 252, 255],
        },
        columnStyles: {
            0: { cellWidth: 16, halign: 'center', textColor: textMuted },
            1: { cellWidth: 92, fontStyle: 'bold', textColor: primaryNavy },
            2: { cellWidth: 'auto' },
            3: { cellWidth: 30, halign: 'center', fontStyle: 'bold' },
            4: { cellWidth: 60, halign: 'right' },
            5: { cellWidth: 66, halign: 'right' },
            6: { cellWidth: 32, halign: 'center' },
            7: { cellWidth: 66, halign: 'right', fontStyle: 'bold', textColor: primaryNavy },
        },
        didParseCell: (data) => {
            // Alinear a la derecha los encabezados de las columnas de valores.
            if (data.section === 'head' && [4, 5, 7].includes(data.column.index)) {
                data.cell.styles.halign = 'right';
            }
            if (data.section === 'head' && data.column.index === 2) {
                data.cell.styles.halign = 'left';
            }
            if (data.section === 'foot') {
                if (data.column.index === 2) data.cell.styles.halign = 'right';
                if ([5, 7].includes(data.column.index)) data.cell.styles.halign = 'right';
            }
        },
        styles: {
            overflow: 'linebreak',
        },
    });

    let finalY = (doc as any).lastAutoTable?.finalY || y;
    finalY += 8;

    // ─────────────────────────────────────────────────────────────
    // 5. SECCIÓN DE TOTALES Y PAGO
    // ─────────────────────────────────────────────────────────────
    const { subtotalBruto, descuentoTotal, subtotal, iva, granTotal } = calculatePdfTotals(items, quote);
    // El resumen siempre muestra el desglose bruto -> descuentos -> neto para que
    // coincida con las columnas de la tabla, haya o no descuento.
    const hasDiscount = true;
    const boxH = 74;

    // Caja Bancaria (Izquierda)
    const bankBoxW = 310;
    const bankBoxH = boxH;
    doc.setFillColor(...bgLight);
    doc.setDrawColor(...borderLight);
    doc.setLineWidth(0.75);
    doc.roundedRect(margin, finalY, bankBoxW, bankBoxH, 3, 3, 'FD');

    doc.setFontSize(7);
    doc.setFont('helvetica', 'bold');
    doc.setTextColor(...primaryNavy);
    doc.text('FORMA DE PAGO & CONSIGNACIÓN', margin + 6, finalY + 11);

    doc.setFontSize(6.5);
    doc.setFont('helvetica', 'normal');
    doc.setTextColor(...textDark);
    doc.text('• BANCOLOMBIA Cta Cte: 008927404-01  |  Convenio Recaudo: 34368', margin + 6, finalY + (hasDiscount ? 23 : 22));
    doc.text('• BANCO DE BOGOTÁ Cta Cte: 406-007-252  |  Código Recaudo: 008617', margin + 6, finalY + (hasDiscount ? 34 : 31));
    doc.setTextColor(...textMuted);
    doc.text('Enviar soporte al email cartera@firplak.com con copia a su asesor comercial.', margin + 6, finalY + (hasDiscount ? 46 : 41));

    doc.setFontSize(7);
    doc.setFont('helvetica', 'bold');
    doc.setTextColor(...secondaryBlue);
    doc.text('VALIDEZ DE LA OFERTA: 15 DÍAS HÁBILES', margin + 6, finalY + (hasDiscount ? 64 : 52));

    // Caja de Totales (Derecha)
    const totalsW = 185;
    const totalsH = boxH;
    const totalsX = pageWidth - margin - totalsW;

    doc.setFillColor(...bgLight);
    doc.setDrawColor(...borderLight);
    doc.setLineWidth(0.75);
    doc.roundedRect(totalsX, finalY, totalsW, totalsH, 3, 3, 'FD');

    if (hasDiscount) {
        // Fila 1: Subtotal Bruto sin IVA
        doc.setFontSize(7);
        doc.setFont('helvetica', 'bold');
        doc.setTextColor(...textMuted);
        doc.text('SUBTOTAL BRUTO (SIN IVA)', totalsX + 8, finalY + 12);
        doc.setFont('helvetica', 'normal');
        doc.setTextColor(...textDark);
        doc.text(`${isUSD ? 'USD $' : '$'} ${currencyFormatter.format(subtotalBruto)}`, totalsX + totalsW - 8, finalY + 12, { align: 'right' });

        // Fila 2: Descuento Comercial en pesos
        doc.setFontSize(7);
        doc.setFont('helvetica', 'bold');
        doc.setTextColor(22, 163, 74); // Verde oscuro #16A34A
        doc.text('DESCUENTOS', totalsX + 8, finalY + 23);
        doc.text(`${descuentoTotal > 0 ? '-' : ''}${isUSD ? 'USD $' : '$'} ${currencyFormatter.format(descuentoTotal)}`, totalsX + totalsW - 8, finalY + 23, { align: 'right' });

        // Fila 3: Subtotal Neto sin IVA
        doc.setFontSize(7);
        doc.setFont('helvetica', 'bold');
        doc.setTextColor(...textMuted);
        doc.text('SUBTOTAL NETO (SIN IVA)', totalsX + 8, finalY + 34);
        doc.setFont('helvetica', 'bold');
        doc.setTextColor(...textDark);
        doc.text(`${isUSD ? 'USD $' : '$'} ${currencyFormatter.format(subtotal)}`, totalsX + totalsW - 8, finalY + 34, { align: 'right' });

        // Fila 4: IVA
        doc.setFontSize(7);
        doc.setFont('helvetica', 'normal');
        doc.setTextColor(...textMuted);
        doc.text(isUSD ? 'IVA (0% Exportación)' : 'IVA (19%)', totalsX + 8, finalY + 45);
        doc.setTextColor(...textDark);
        doc.text(`${isUSD ? 'USD $' : '$'} ${currencyFormatter.format(iva)}`, totalsX + totalsW - 8, finalY + 45, { align: 'right' });

        // Barra destacada Gran Total con IVA
        doc.setFillColor(...primaryNavy);
        doc.rect(totalsX, finalY + 52, totalsW, 22, 'F');
        doc.setFontSize(8);
        doc.setFont('helvetica', 'bold');
        doc.setTextColor(255, 255, 255);
        doc.text('GRAN TOTAL (CON IVA)', totalsX + 8, finalY + 66);
        doc.setFontSize(9.5);
        doc.text(`${isUSD ? 'USD $' : '$'} ${currencyFormatter.format(granTotal)}`, totalsX + totalsW - 8, finalY + 66.5, { align: 'right' });
    } else {
        // Fila Subtotal sin IVA
        doc.setFontSize(7.5);
        doc.setFont('helvetica', 'bold');
        doc.setTextColor(...textMuted);
        doc.text('SUBTOTAL (SIN IVA)', totalsX + 8, finalY + 13);
        doc.setFont('helvetica', 'bold');
        doc.setTextColor(...textDark);
        doc.text(`${isUSD ? 'USD $' : '$'} ${currencyFormatter.format(subtotal)}`, totalsX + totalsW - 8, finalY + 13, { align: 'right' });

        // Fila IVA
        doc.setFontSize(7.5);
        doc.setFont('helvetica', 'normal');
        doc.setTextColor(...textMuted);
        doc.text(isUSD ? 'IVA (0% Exportación)' : 'IVA (19%)', totalsX + 8, finalY + 26);
        doc.setTextColor(...textDark);
        doc.text(`${isUSD ? 'USD $' : '$'} ${currencyFormatter.format(iva)}`, totalsX + totalsW - 8, finalY + 26, { align: 'right' });

        // Barra destacada Gran Total con IVA
        doc.setFillColor(...primaryNavy);
        doc.rect(totalsX, finalY + 35, totalsW, 23, 'F');
        doc.setFontSize(8.5);
        doc.setFont('helvetica', 'bold');
        doc.setTextColor(255, 255, 255);
        doc.text('GRAN TOTAL (CON IVA)', totalsX + 8, finalY + 49.5);
        doc.setFontSize(10);
        doc.text(`${isUSD ? 'USD $' : '$'} ${currencyFormatter.format(granTotal)}`, totalsX + totalsW - 8, finalY + 50, { align: 'right' });
    }

    finalY += boxH + 10;

    // ─────────────────────────────────────────────────────────────
    // 6. PLANOS / OBSERVACIONES / ESPECIFICACIONES TÉCNICAS
    // ─────────────────────────────────────────────────────────────
    if (quote?.planos_hidromasaje || quote?.notas_sap || quote?.comentarios) {
        const obsH = 44;
        doc.setFillColor(...bgLight);
        doc.setDrawColor(...borderLight);
        doc.setLineWidth(0.75);
        doc.roundedRect(margin, finalY, contentWidth, obsH, 3, 3, 'FD');

        doc.setFillColor(...bgHeader);
        doc.rect(margin, finalY, contentWidth, 12, 'F');
        doc.setFontSize(7);
        doc.setFont('helvetica', 'bold');
        doc.setTextColor(...primaryNavy);
        doc.text('OBSERVACIONES Y CONDICIONES ESPECÍFICAS', margin + 6, finalY + 8.5);

        let oy = finalY + 20;
        doc.setFontSize(7);
        if (quote?.fecha_entrega) {
            doc.setFont('helvetica', 'bold');
            doc.setTextColor(...textDark);
            doc.text(`Fecha estimada de entrega: ${format(new Date(quote.fecha_entrega), "dd/MM/yyyy")}`, margin + 6, oy);
            oy += 9;
        }
        if (quote?.notas_sap) {
            doc.setFont('helvetica', 'normal');
            doc.setTextColor(...textDark);
            doc.text(`Notas SAP: ${quote.notas_sap.substring(0, 110)}`, margin + 6, oy);
            oy += 9;
        }
        if (quote?.comentarios) {
            doc.setFont('helvetica', 'normal');
            doc.setTextColor(...textMuted);
            doc.text(`Comentarios: ${quote.comentarios.substring(0, 110)}`, margin + 6, oy);
        }
        finalY += obsH + 10;
    } else {
        finalY += 5;
    }

    // ─────────────────────────────────────────────────────────────
    // 7. FIRMAS Y ACEPTACIÓN DEL DOCUMENTO
    // ─────────────────────────────────────────────────────────────
    // Obtener nombre y correo del asesor comercial (prioridad: asesor logueado en CRM)
    let displayAdvisorName = (advisorName && advisorName !== 'Asesor Firplak') ? advisorName : '';
    let displayAdvisorEmail = advisorEmail || '';
    let displayAdvisorPhone = '';

    // 1. Prioridad: Resolver usuario logueado en la sesión del CRM
    if ((!displayAdvisorName || !displayAdvisorEmail || !displayAdvisorPhone) && typeof window !== 'undefined' && process.env.NEXT_PUBLIC_SUPABASE_URL) {
        try {
            const { supabase } = await import('@/lib/supabase');
            const { data: sessionData } = await supabase.auth.getSession();
            const sessionEmail = sessionData?.session?.user?.email;
            if (sessionEmail) {
                const { data: loggedUser } = await supabase
                    .from('CRM_Usuarios')
                    .select('full_name, email, telefono')
                    .eq('email', sessionEmail)
                    .maybeSingle();

                if (loggedUser?.full_name && !displayAdvisorName) {
                    displayAdvisorName = loggedUser.full_name;
                }
                if (loggedUser?.email && !displayAdvisorEmail) {
                    displayAdvisorEmail = loggedUser.email;
                }
                if (loggedUser?.telefono && !displayAdvisorPhone) {
                    displayAdvisorPhone = loggedUser.telefono;
                }
            }
        } catch (e) {
            console.warn('No se pudo obtener datos del usuario logueado para el PDF:', e);
        }
    }

    // 2. Fallback: Propietario de la oportunidad si no se pudo resolver el usuario logueado
    if ((!displayAdvisorName || !displayAdvisorEmail || !displayAdvisorPhone) && opportunity?.owner_user_id && process.env.NEXT_PUBLIC_SUPABASE_URL) {
        try {
            const { supabase } = await import('@/lib/supabase');
            const { data: userData } = await supabase
                .from('CRM_Usuarios')
                .select('full_name, email, telefono')
                .eq('id', opportunity.owner_user_id)
                .maybeSingle();

            if (userData?.full_name && !displayAdvisorName) {
                displayAdvisorName = userData.full_name;
            }
            if (userData?.email && !displayAdvisorEmail) {
                displayAdvisorEmail = userData.email;
            }
            if (userData?.telefono && !displayAdvisorPhone) {
                displayAdvisorPhone = userData.telefono;
            }
        } catch (e) {
            console.warn('No se pudo obtener el nombre/correo del asesor:', e);
        }
    }

    if (!displayAdvisorEmail && displayAdvisorName && displayAdvisorName !== 'Asesor Firplak') {
        try {
            const { supabase } = await import('@/lib/supabase');
            const { data: userByName } = await supabase
                .from('CRM_Usuarios')
                .select('email')
                .ilike('full_name', displayAdvisorName)
                .maybeSingle();
            if (userByName?.email) {
                displayAdvisorEmail = userByName.email;
            }
        } catch (e) {
            // ignore
        }
    }

    if (!displayAdvisorName) {
        displayAdvisorName = 'Asesor Firplak';
    }
    if (!displayAdvisorEmail) {
        displayAdvisorEmail = 'cartera@firplak.com';
    }

    const signCardW = (contentWidth - cardGap) / 2;
    const signCardH = 44;
    const signLeftX = margin;
    const signRightX = margin + signCardW + cardGap;

    // Caja Firma Cliente
    doc.setDrawColor(...borderLight);
    doc.setFillColor(...bgLight);
    doc.roundedRect(signLeftX, finalY, signCardW, signCardH, 3, 3, 'FD');
    
    doc.setFontSize(6.5);
    doc.setFont('helvetica', 'bold');
    doc.setTextColor(...textMuted);
    doc.text('ACEPTADO POR EL CLIENTE', signLeftX + 6, finalY + 9);
    
    doc.setDrawColor(...textMuted);
    doc.setLineWidth(0.5);
    doc.line(signLeftX + 6, finalY + 28, signLeftX + signCardW - 6, finalY + 28);
    
    doc.setFontSize(6.5);
    doc.setFont('helvetica', 'normal');
    doc.setTextColor(...textDark);
    doc.text(`Firma / C.C. o NIT: ____________________  Fecha: ___/___/______`, signLeftX + 6, finalY + 38);

    // Caja Firma Asesor Firplak
    doc.setDrawColor(...borderLight);
    doc.setFillColor(...bgLight);
    doc.roundedRect(signRightX, finalY, signCardW, signCardH, 3, 3, 'FD');

    doc.setFontSize(6.5);
    doc.setFont('helvetica', 'bold');
    doc.setTextColor(...primaryNavy);
    doc.text('FIRPLAK S.A.S. - ASESOR COMERCIAL', signRightX + 6, finalY + 9);

    doc.setFontSize(7.5);
    doc.setFont('helvetica', 'bold');
    doc.setTextColor(...textDark);
    doc.text(displayAdvisorName, signRightX + 6, finalY + 22);

    doc.setFontSize(6.5);
    doc.setFont('helvetica', 'normal');
    doc.setTextColor(...textMuted);
    const phoneToDisplay = displayAdvisorPhone ? `Contacto Asesor / Tel: ${displayAdvisorPhone} • PBX: (604) 444 17 71` : `Contacto Asesor / PBX: (604) 444 17 71`;
    doc.text(phoneToDisplay, signRightX + 6, finalY + 33);
    doc.text(formatQuoteAdvisorEmailLine(displayAdvisorEmail), signRightX + 6, finalY + 41);

    // ─────────────────────────────────────────────────────────────
    // 8. TEXTO LEGAL Y PIE DE PÁGINA
    // ─────────────────────────────────────────────────────────────
    const boxBottom = finalY + signCardH;
    const legalText = 'Con la firma o aceptación de este documento (vía e-mail), usted nos autoriza para tratar sus datos personales de acuerdo con la Ley Colombiana 1581 de 2012 "Protección de Datos Personales" y nuestra política disponible en www.firplak.com/privacy_policies.';

    doc.setFontSize(5.5);
    doc.setFont('helvetica', 'normal');
    const legalLines = doc.splitTextToSize(legalText, contentWidth);
    const legalHeight = legalLines.length * 7;
    const totalFooterHeight = legalHeight + 6 + 9 + 5 + 8; // Altura requerida con espacios confortables

    // Si no cabe en la página actual, saltar de página
    if (boxBottom + 20 + totalFooterHeight > pageHeight - margin) {
        doc.addPage();
        finalY = margin;
    }

    // Posicionamiento armónico: si hay espacio suficiente, anclar elegantemente al pie de página;
    // si no, mantener una separación mínima holgada de 24pt respecto a las firmas.
    let footerY = Math.max(boxBottom + 24, pageHeight - margin - totalFooterHeight);

    // Línea 1: Tratamiento de datos personales
    doc.setTextColor(...textMuted);
    doc.text(legalLines, pageWidth / 2, footerY, { align: 'center' });
    footerY += legalHeight + 6;

    // Línea 2: Autorretenedores
    doc.setFontSize(6.5);
    doc.setFont('helvetica', 'bold');
    doc.setTextColor(...primaryNavy);
    doc.text('SOMOS AUTORRETENEDORES RES. 64 DE MAYO 3 DE 1995', pageWidth / 2, footerY, { align: 'center' });
    footerY += 9;

    // Línea 3: Dirección y canales de contacto
    doc.setFontSize(6);
    doc.setFont('helvetica', 'normal');
    doc.setTextColor(...textMuted);
    doc.text('Autopista Sur, Calle 29 No. 41-15 Itagüí – Antioquia • PBX: (604) 444 17 71 • Fax: (604) 281 76 07 • www.firplak.com', pageWidth / 2, footerY, { align: 'center' });

    return doc;
}

export async function generateQuotePdfBlob(
    quote: any,
    items: any[],
    account: any,
    opportunity: any,
    advisorName?: string,
    advisorEmail?: string
): Promise<Blob> {
    const doc = await buildQuotePdfDoc(quote, items, account, opportunity, advisorName, advisorEmail);
    const pdfArrayBuffer = doc.output('arraybuffer');
    return new Blob([pdfArrayBuffer], { type: 'application/pdf' });
}

export async function generateQuotePdf(
    quote: any,
    items: any[],
    account: any,
    opportunity: any,
    save = true,
    advisorName?: string,
    advisorEmail?: string
): Promise<string | void> {
    const doc = await buildQuotePdfDoc(quote, items, account, opportunity, advisorName, advisorEmail);

    if (save) {
        const pdfArrayBuffer = doc.output('arraybuffer');
        const safeFileName = `Cotizacion_${(quote.numero_cotizacion || 'Borrador').toString().replace(/[/\\?%*:|"<>]/g, '_')}.pdf`;

        // Intentar usar File System Access API si está disponible
        if (typeof window !== 'undefined' && 'showSaveFilePicker' in window) {
            try {
                const handle = await (window as any).showSaveFilePicker({
                    suggestedName: safeFileName,
                    types: [{
                        description: 'Documento PDF',
                        accept: { 'application/pdf': ['.pdf'] },
                    }],
                });
                const writable = await handle.createWritable();
                await writable.write(pdfArrayBuffer);
                await writable.close();
                return;
            } catch (err: any) {
                if (err.name === 'AbortError') return;
                console.warn('showSaveFilePicker no disponible o cancelado, usando fallback:', err);
            }
        }

        // Fallback tradicional
        const blob = new Blob([pdfArrayBuffer], { type: 'application/pdf' });
        saveAs(blob, safeFileName);
    } else {
        const dataUriString = doc.output('datauristring');
        const base64Content = dataUriString.split(',')[1];
        return base64Content;
    }
}
