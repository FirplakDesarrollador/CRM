import * as ExcelJS from 'exceljs';
import { saveAs } from 'file-saver';
import { formatOpportunityCategories } from '@/lib/opportunityCategories';
import { resolveOpportunityCloseDate } from '@/lib/opportunityCloseDate';
import { formatDateOnlyDMY } from '@/lib/dateFilterHelpers';

/**
 * Interface parameter for columns
 */
export interface ExportColumn<T> {
  header: string;
  key: keyof T | string;
  width?: number;
}

/**
 * Helper to download an array of objects to Excel
 */
export const downloadExcel = async <T extends object>(
  data: T[], 
  columns: ExportColumn<T>[], 
  filename: string, 
  sheetName: string = 'Datos'
) => {
  const workbook = new ExcelJS.Workbook();
  const worksheet = workbook.addWorksheet(sheetName);

  worksheet.columns = columns.map(col => ({
    header: col.header,
    key: col.key as string,
    width: col.width || 20
  }));

  // Style Header
  worksheet.getRow(1).font = { bold: true, color: { argb: 'FFFFFFFF' } };
  worksheet.getRow(1).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF254153' } };

  // Add Data
  worksheet.addRows(data);

  // Generate buffer and save
  const buffer = await workbook.xlsx.writeBuffer();
  const fileType = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet;charset=UTF-8';
  const blob = new Blob([buffer], { type: fileType });
  saveAs(blob, `${filename}_${new Date().toISOString().split('T')[0]}.xlsx`);
};

/**
 * Helper to download an array of objects to CSV
 */
export const downloadCSV = <T extends object>(
  data: T[], 
  columns: ExportColumn<T>[], 
  filename: string
) => {
  if (data.length === 0) return;

  const delimiter = ';'; // Using semicolon is generally better for Excel to open CSV correctly in LATAM
  const headers = columns.map(c => `"${c.header}"`).join(delimiter);

  const rows = data.map(item => {
    return columns.map(col => {
      const value = item[col.key as keyof T];
      const stringValue = (value === null || value === undefined) ? '' : String(value);
      // Escape quotes
      const escapedValue = stringValue.replace(/"/g, '""');
      return `"${escapedValue}"`;
    }).join(delimiter);
  });

  const csvContent = [headers, ...rows].join('\n');
  
  // Add BOM for UTF-8 support in Excel
  const blob = new Blob(['\uFEFF' + csvContent], { type: 'text/csv;charset=utf-8;' });
  saveAs(blob, `${filename}_${new Date().toISOString().split('T')[0]}.csv`);
};

export interface SopRow {
  // number en fechas válidas; "Sin fecha" cuando la oportunidad no tiene fecha de entrega
  anio_fact: number | string;
  mes_planta: string;
  mes_comercial: string;
  estado: string;
  asesor: string;
  grupo_cliente: string;
  subgrupo_cliente: string;
  cliente: string;
  codigo_articulo: string;
  descripcion_articulo: string;
  planta: string;
  familia: string;
  valor_unit: number;
  cantidad_total: number;
  valor_total: number;
  probabilidad: number;
  quincena: number | string;
}

/**
 * Generates and downloads the S&OP Report with 'S&OP' detailed sheet and 'TD' Pivot Table sheet.
 */
export const downloadSopExcel = async (
  data: SopRow[],
  filename: string
) => {
  const workbook = new ExcelJS.Workbook();

  // ==========================================
  // SHEET 1: S&OP (Plain data list)
  // ==========================================
  const wsSop = workbook.addWorksheet('S&OP');

  const columnsSop = [
    { header: 'Año fact', key: 'anio_fact', width: 12 },
    { header: 'Mes Planta', key: 'mes_planta', width: 15 },
    { header: 'Mes Comercial', key: 'mes_comercial', width: 15 },
    { header: 'Pedido / Proyectado', key: 'estado', width: 22 },
    { header: 'Asesor', key: 'asesor', width: 25 },
    { header: 'Grupo Cliente', key: 'grupo_cliente', width: 20 },
    { header: 'Subgrupo Cliente', key: 'subgrupo_cliente', width: 22 },
    { header: 'Cliente', key: 'cliente', width: 35 },
    { header: 'Código del Artículo', key: 'codigo_articulo', width: 25 },
    { header: 'Descripción del Artículo', key: 'descripcion_articulo', width: 40 },
    { header: 'Planta', key: 'planta', width: 12 },
    { header: 'Familia', key: 'familia', width: 25 },
    { header: 'Valor Unit', key: 'valor_unit', width: 15 },
    { header: 'Cantidad Total', key: 'cantidad_total', width: 15 },
    { header: 'Valor Total', key: 'valor_total', width: 18 },
    { header: '% de Probabilidad', key: 'probabilidad', width: 18 },
    { header: 'Quincena', key: 'quincena', width: 10 }
  ];

  wsSop.columns = columnsSop.map(col => ({
    header: col.header,
    key: col.key,
    width: col.width
  }));

  // Style S&OP Header
  const headerRow = wsSop.getRow(1);
  headerRow.font = { bold: true, color: { argb: 'FFFFFFFF' }, name: 'Segoe UI', size: 10 };
  headerRow.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF254153' } };
  headerRow.height = 24;
  headerRow.alignment = { vertical: 'middle', horizontal: 'center' };

  // Add S&OP Rows
  data.forEach((item) => {
    const row = wsSop.addRow({
      ...item,
      // Representar probabilidad como decimal para que Excel lo formatee como %
      probabilidad: item.probabilidad / 100
    });
    
    // Format numeric values
    row.getCell('valor_unit').numFmt = '$#,##0';
    row.getCell('cantidad_total').numFmt = '#,##0';
    row.getCell('valor_total').numFmt = '$#,##0';
    row.getCell('probabilidad').numFmt = '0%';
    // No aplicar formato numérico a "Sin fecha" para evitar NaN en Excel
    if (typeof item.anio_fact === 'number') {
      row.getCell('anio_fact').numFmt = '0';
    }
    if (typeof item.quincena === 'number') {
      row.getCell('quincena').numFmt = '0';
    }
    row.font = { name: 'Segoe UI', size: 10 };
  });

  // Add borders to cells in S&OP sheet
  wsSop.eachRow((row, rowNumber) => {
    if (rowNumber > 1) {
      row.eachCell((cell) => {
        cell.border = {
          top: { style: 'thin', color: { argb: 'FFE2E8F0' } },
          bottom: { style: 'thin', color: { argb: 'FFE2E8F0' } },
          left: { style: 'thin', color: { argb: 'FFE2E8F0' } },
          right: { style: 'thin', color: { argb: 'FFE2E8F0' } }
        };
      });
    }
  });


  // ==========================================
  // SHEET 2: TD (Pivot Table simulation)
  // ==========================================
  const wsTd = workbook.addWorksheet('TD');

  // 1. Extract dimensions (Channels, Years, Months)
  const channels = Array.from(new Set(data.map(d => d.grupo_cliente || 'Desconocido'))).sort();
  
  // Get unique Year-Month combinations. "Sin fecha" se agrupa al final, no como NaN.
  type SopYearKey = number | string;
  const yearMonthMap = new Map<SopYearKey, Set<string>>();
  data.forEach(d => {
    const yr: SopYearKey = (d.anio_fact !== null && d.anio_fact !== undefined && d.anio_fact !== 0)
      ? d.anio_fact
      : new Date().getFullYear();
    const ms = d.mes_comercial || 'Desconocido';
    if (!yearMonthMap.has(yr)) {
      yearMonthMap.set(yr, new Set<string>());
    }
    yearMonthMap.get(yr)!.add(ms);
  });

  const sortedYears = Array.from(yearMonthMap.keys()).sort((a, b) => {
    const aNum = typeof a === 'number';
    const bNum = typeof b === 'number';
    if (aNum && bNum) return (a as number) - (b as number);
    if (aNum && !bNum) return -1;
    if (!aNum && bNum) return 1;
    return String(a).localeCompare(String(b), 'es');
  });
  
  // Meses ordenados en español para orden correcto en columnas
  const mesOrden: Record<string, number> = {
    'Enero': 1, 'Febrero': 2, 'Marzo': 3, 'Abril': 4, 'Mayo': 5, 'Junio': 6,
    'Julio': 7, 'Agosto': 8, 'Septiembre': 9, 'Octubre': 10, 'Noviembre': 11, 'Diciembre': 12
  };
  
  // Estructura de columnas para cabeceras en TD
  // Columna A (1): "Etiquetas de fila"
  // Siguientes columnas mapeadas por año y mes
  interface ColDef {
    colIndex: number;
    year: number | string | null;
    month: string | null;
    isTotal: boolean;
    headerLabel: string;
  }
  const colDefs: ColDef[] = [];
  let colCounter = 2; // Inicia en B

  sortedYears.forEach(year => {
    const months = Array.from(yearMonthMap.get(year) || []).sort((a, b) => {
      return (mesOrden[a] || 99) - (mesOrden[b] || 99);
    });
    
    months.forEach(month => {
      colDefs.push({
        colIndex: colCounter++,
        year: year,
        month: month,
        isTotal: false,
        headerLabel: month
      });
    });
    
    // Columna Total del Año
    colDefs.push({
      colIndex: colCounter++,
      year: year,
      month: null,
      isTotal: true,
      headerLabel: `Total ${year}`
    });
  });

  // Columna Total General al final
  const totalGeneralColIndex = colCounter++;
  
  // 2. Escribir Cabecera de la Tabla Dinámica
  wsTd.mergeCells(1, 1, 1, 3);
  const titleCell = wsTd.getCell(1, 1);
  titleCell.value = 'Suma de Valor Total';
  titleCell.font = { bold: true, name: 'Segoe UI', size: 10, color: { argb: 'FF254153' } };

  // Fila de Años (Fila 3)
  wsTd.getCell(3, 1).value = 'Etiquetas de fila';
  wsTd.getCell(3, 1).font = { bold: true, name: 'Segoe UI', size: 10 };
  
  // Combinar celdas de cabecera por años
  let currentStartCol = 2;
  sortedYears.forEach(year => {
    const monthsInYear = yearMonthMap.get(year)?.size || 0;
    const endCol = currentStartCol + monthsInYear; // Meses + Total
    wsTd.mergeCells(3, currentStartCol, 3, endCol);
    const yrCell = wsTd.getCell(3, currentStartCol);
    yrCell.value = year;
    yrCell.alignment = { horizontal: 'center' };
    yrCell.font = { bold: true, name: 'Segoe UI', size: 10, color: { argb: 'FFFFFFFF' } };
    yrCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF254153' } };
    currentStartCol = endCol + 1;
  });
  
  // Total general en la fila de años
  wsTd.getCell(3, totalGeneralColIndex).value = 'Total general';
  wsTd.getCell(3, totalGeneralColIndex).font = { bold: true, name: 'Segoe UI', size: 10, color: { argb: 'FFFFFFFF' } };
  wsTd.getCell(3, totalGeneralColIndex).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1E293B' } };
  wsTd.getCell(3, totalGeneralColIndex).alignment = { horizontal: 'center' };

  // Fila de Meses / Sub-cabeceras (Fila 4)
  wsTd.getCell(4, 1).value = ''; // Vacío
  colDefs.forEach(def => {
    const cell = wsTd.getCell(4, def.colIndex);
    cell.value = def.headerLabel;
    cell.font = { bold: true, name: 'Segoe UI', size: 9 };
    cell.alignment = { horizontal: 'center' };
    if (def.isTotal) {
      cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFE2E8F0' } };
    }
  });

  // 3. Escribir Datos de Canales (Fila 5 en adelante)
  let rowIdx = 5;
  const colTotals: Record<number, number> = {};
  let absoluteTotal = 0;

  channels.forEach(channel => {
    const row = wsTd.getRow(rowIdx);
    row.getCell(1).value = channel;
    row.getCell(1).font = { name: 'Segoe UI', size: 10 };
    
    let channelRowTotal = 0;
    const channelYearTotals: Record<string, number> = {};

    colDefs.forEach(def => {
      const cell = row.getCell(def.colIndex);
      cell.numFmt = '$#,##0';
      cell.font = { name: 'Segoe UI', size: 10 };

      if (!def.isTotal) {
        // Filtrar datos para este canal, año y mes
        const val = data
          .filter(d => d.grupo_cliente === channel && d.anio_fact === def.year && d.mes_comercial === def.month)
          .reduce((sum, curr) => sum + (curr.valor_total || 0), 0);
        
        cell.value = val || null; // No escribir cero para verse más limpio
        
        // Sumar a acumuladores
        channelRowTotal += val;
        channelYearTotals[def.year!] = (channelYearTotals[def.year!] || 0) + val;
        colTotals[def.colIndex] = (colTotals[def.colIndex] || 0) + val;
      } else {
        // Celda de Total de Año
        const yearVal = channelYearTotals[def.year!] || 0;
        cell.value = yearVal || null;
        cell.font = { bold: true, name: 'Segoe UI', size: 10 };
        cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF8FAFC' } };
        colTotals[def.colIndex] = (colTotals[def.colIndex] || 0) + yearVal;
      }
    });

    // Celda Total General del Canal
    const genCell = row.getCell(totalGeneralColIndex);
    genCell.value = channelRowTotal;
    genCell.font = { bold: true, name: 'Segoe UI', size: 10 };
    genCell.numFmt = '$#,##0';
    genCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF1F5F9' } };
    absoluteTotal += channelRowTotal;

    rowIdx++;
  });

  // 4. Escribir Fila de Total General al Final
  const totalRow = wsTd.getRow(rowIdx);
  totalRow.getCell(1).value = 'Total general';
  totalRow.getCell(1).font = { bold: true, name: 'Segoe UI', size: 10 };
  
  colDefs.forEach(def => {
    const cell = totalRow.getCell(def.colIndex);
    cell.value = colTotals[def.colIndex] || 0;
    cell.font = { bold: true, name: 'Segoe UI', size: 10 };
    cell.numFmt = '$#,##0';
    if (def.isTotal) {
      cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFE2E8F0' } };
    } else {
      cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF8FAFC' } };
    }
  });

  // Celda Total Absoluto al final
  const absCell = totalRow.getCell(totalGeneralColIndex);
  absCell.value = absoluteTotal;
  absCell.font = { bold: true, name: 'Segoe UI', size: 10 };
  absCell.numFmt = '$#,##0';
  absCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFE2E8F0' } };

  // Bordes para la pestaña TD
  wsTd.eachRow((row, rIdx) => {
    if (rIdx >= 3) {
      row.eachCell((cell) => {
        cell.border = {
          top: { style: 'thin', color: { argb: 'FFCBD5E1' } },
          bottom: { style: 'thin', color: { argb: 'FFCBD5E1' } },
          left: { style: 'thin', color: { argb: 'FFCBD5E1' } },
          right: { style: 'thin', color: { argb: 'FFCBD5E1' } }
        };
      });
    }
  });

  // Ajustar anchos de columna en TD
  wsTd.getColumn(1).width = 25;
  for (let i = 2; i <= totalGeneralColIndex; i++) {
    wsTd.getColumn(i).width = 16;
  }

  // ==========================================
  // Generate buffer and save
  // ==========================================
  const buffer = await workbook.xlsx.writeBuffer();
  const fileType = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet;charset=UTF-8';
  const blob = new Blob([buffer], { type: fileType });
  saveAs(blob, `${filename}_${new Date().toISOString().split('T')[0]}.xlsx`);
};

export interface OpportunityFlattenLookups {
  userMap: Map<string, string>;
  segmentMap: Map<number | string, string>;
  lossReasonMap: Map<number, string>;
  deptMap: Map<number, string>;
  cityMap: Map<number, string>;
  canalMap: Map<string, string>;
  countryMap: Map<number | string, string>;
  contactLookups?: OpportunityContactLookups;
}

/**
 * Contacto usado por el informe de oportunidades.
 * En CRM_Contactos el celular está en `telefono` (no existe columna `celular`).
 * El vínculo con la oportunidad es `CRM_Oportunidades.contactos_ids` (uuid[]).
 */
export interface ReportContactChannel {
  id: string;
  account_id?: string | null;
  email?: string | null;
  telefono?: string | null;
  es_principal?: boolean | null;
  is_deleted?: boolean | null;
}

export interface OpportunityContactLookups {
  byId: Map<string, ReportContactChannel>;
  primaryByAccountId: Map<string, ReportContactChannel>;
}

/** Mismo tamaño que el lookup de usuarios: un .in() por lote, nunca una consulta por fila. */
export const CONTACT_LOOKUP_CHUNK = 200;

function trimmedText(value: unknown): string {
  if (value === null || value === undefined) return '';
  return String(value).trim();
}

/** Vacío, "-" y "—" no son un correo ni un celular. */
function channelValue(value: unknown): string {
  const text = trimmedText(value);
  if (!text || text === '-' || text === '—') return '';
  return text;
}

function uniqueTexts(values: string[]): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const value of values) {
    const text = value.trim();
    if (!text || seen.has(text)) continue;
    seen.add(text);
    out.push(text);
  }
  return out;
}

function joinedAccount(cuenta: unknown): { id?: unknown; email?: unknown; telefono?: unknown } | null {
  if (!cuenta) return null;
  const row = Array.isArray(cuenta) ? cuenta[0] : cuenta;
  if (!row || typeof row !== 'object') return null;
  return row as { id?: unknown; email?: unknown; telefono?: unknown };
}

function accountIdOf(item: { account_id?: unknown; cuenta?: unknown } | null | undefined): string {
  return trimmedText(item?.account_id) || trimmedText(joinedAccount(item?.cuenta)?.id);
}

function isUsableContact(contact: ReportContactChannel | null | undefined): contact is ReportContactChannel {
  return !!contact && contact.is_deleted !== true && trimmedText(contact.id).length > 0;
}

/** Ids de CRM_Contactos ligados a la oportunidad (`contactos_ids`), en el orden guardado. */
export function contactIdsFromOpportunity(raw: unknown): string[] {
  if (raw == null) return [];
  if (Array.isArray(raw)) return uniqueTexts(raw.map((value) => trimmedText(value)));
  if (typeof raw !== 'string') return [];
  const trimmed = raw.trim();
  if (!trimmed || trimmed === '{}') return [];
  if (trimmed.startsWith('{') && trimmed.endsWith('}')) {
    return uniqueTexts(trimmed.slice(1, -1).split(',').map((part) => part.trim().replace(/^"|"$/g, '')));
  }
  return uniqueTexts([trimmed]);
}

/**
 * Correo y celular de la fila del informe.
 * 1. Contactos de `contactos_ids` (se omiten borrados; si hay varios se unen).
 * 2. Si no hay contacto usable: el contacto principal de la cuenta (`es_principal`).
 * 3. Si ese contacto no trae el dato: `email` / `telefono` de CRM_Cuentas.
 * 4. Si tampoco: blanco.
 * Un contacto ligado con el campo vacío no se reemplaza por el de la cuenta.
 */
export function resolveOpportunityContactChannels(
  item: { account_id?: unknown; contactos_ids?: unknown; cuenta?: unknown } | null | undefined,
  lookups?: OpportunityContactLookups
): { correo: string; celular: string } {
  const linked = contactIdsFromOpportunity(item?.contactos_ids)
    .map((id) => lookups?.byId.get(id))
    .filter(isUsableContact);

  if (linked.length > 0) {
    return {
      correo: uniqueTexts(linked.map((contact) => channelValue(contact.email))).join(', '),
      celular: uniqueTexts(linked.map((contact) => channelValue(contact.telefono))).join(', ')
    };
  }

  const account = joinedAccount(item?.cuenta);
  const primary = lookups?.primaryByAccountId.get(accountIdOf(item));
  const primaryContact = isUsableContact(primary) ? primary : undefined;
  return {
    correo: channelValue(primaryContact?.email) || channelValue(account?.email),
    celular: channelValue(primaryContact?.telefono) || channelValue(account?.telefono)
  };
}

function collectLinkedContactIds(
  rows: Array<{ contactos_ids?: unknown }> | null | undefined
): string[] {
  const ids: string[] = [];
  const seen = new Set<string>();
  for (const row of rows || []) {
    for (const id of contactIdsFromOpportunity(row?.contactos_ids)) {
      if (seen.has(id)) continue;
      seen.add(id);
      ids.push(id);
    }
  }
  return ids;
}

function accountIdsNeedingPrimaryContact(
  rows: Array<{ account_id?: unknown; contactos_ids?: unknown; cuenta?: unknown }> | null | undefined,
  byId: Map<string, ReportContactChannel>
): string[] {
  const ids: string[] = [];
  const seen = new Set<string>();
  for (const row of rows || []) {
    const usable = contactIdsFromOpportunity(row?.contactos_ids).some((id) => isUsableContact(byId.get(id)));
    if (usable) continue;
    const accountId = accountIdOf(row);
    if (!accountId || seen.has(accountId)) continue;
    seen.add(accountId);
    ids.push(accountId);
  }
  return ids;
}

function rememberPrimaryContact(
  map: Map<string, ReportContactChannel>,
  contact: ReportContactChannel
) {
  if (!isUsableContact(contact)) return;
  const accountId = trimmedText(contact.account_id);
  if (!accountId) return;
  const current = map.get(accountId);
  if (!current) {
    map.set(accountId, contact);
    return;
  }
  const score = (row: ReportContactChannel) => (channelValue(row.email) ? 1 : 0) + (channelValue(row.telefono) ? 1 : 0);
  if (score(contact) > score(current)) map.set(accountId, contact);
}

/**
 * Trae en lotes los contactos del informe. El informe de oportunidades lee Supabase
 * (con la sesión y el RLS del usuario), no Dexie. `LocalContact` ya guarda `email` y `telefono`.
 */
export async function loadOpportunityContactLookups(
  rows: Array<{ account_id?: unknown; contactos_ids?: unknown; cuenta?: unknown }> | null | undefined,
  fetchers: {
    fetchContactsByIds: (ids: string[]) => Promise<ReportContactChannel[]>;
    fetchPrimaryContactsByAccountIds: (accountIds: string[]) => Promise<ReportContactChannel[]>;
  }
): Promise<OpportunityContactLookups> {
  const byId = new Map<string, ReportContactChannel>();
  const contactIds = collectLinkedContactIds(rows);
  for (let i = 0; i < contactIds.length; i += CONTACT_LOOKUP_CHUNK) {
    const slice = contactIds.slice(i, i + CONTACT_LOOKUP_CHUNK);
    const fetched = await fetchers.fetchContactsByIds(slice);
    for (const row of fetched || []) {
      const id = trimmedText(row?.id);
      if (!id) continue;
      byId.set(id, { ...row, id });
    }
  }

  const primaryByAccountId = new Map<string, ReportContactChannel>();
  const accountIds = accountIdsNeedingPrimaryContact(rows, byId);
  for (let i = 0; i < accountIds.length; i += CONTACT_LOOKUP_CHUNK) {
    const slice = accountIds.slice(i, i + CONTACT_LOOKUP_CHUNK);
    const fetched = await fetchers.fetchPrimaryContactsByAccountIds(slice);
    for (const row of fetched || []) rememberPrimaryContact(primaryByAccountId, row);
  }

  return { byId, primaryByAccountId };
}

export function formatActivityDate(rawDate: unknown): string {
  if (!rawDate) return '-';
  const d = new Date(String(rawDate));
  if (isNaN(d.getTime())) return '-';

  return new Intl.DateTimeFormat('es-CO', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
    timeZone: 'America/Bogota'
  }).format(d).replace(',', '');
}

const EMPTY_ACTIVITY_INFO = {
  fecha_actividad: '-',
  estado_actividad: '-',
  asignado_user_id: null as string | null
};

/** user_id de CRM_Actividades: asesor al que está asignada la actividad. */
function activityAssigneeUserId(activity: { user_id?: unknown } | null | undefined): string | null {
  if (!activity || activity.user_id === null || activity.user_id === undefined) return null;
  const id = String(activity.user_id).trim();
  return id || null;
}

export function resolveOpportunityActivityInfo(actividades: any[] | any) {
  if (!actividades) {
    return { ...EMPTY_ACTIVITY_INFO };
  }

  const actList = (Array.isArray(actividades) ? actividades : [actividades])
    .filter(a => a && !a.is_deleted);

  if (actList.length === 0) {
    return { ...EMPTY_ACTIVITY_INFO };
  }

  // 1. Prioridad: actividades pendientes
  const pending = actList.filter(a => !a.is_completed);
  let target: any;

  if (pending.length > 0) {
    // Ordenar ascendente por vencimiento (la fecha pendiente más próxima primero)
    pending.sort((a, b) => {
      const dateA = new Date(a.fecha_fin || a.fecha_inicio || 0).getTime();
      const dateB = new Date(b.fecha_fin || b.fecha_inicio || 0).getTime();
      return dateA - dateB;
    });
    target = pending[0];
  } else {
    // Si no hay pendientes, la completada más reciente
    actList.sort((a, b) => {
      const dateA = new Date(a.fecha_fin || a.fecha_inicio || 0).getTime();
      const dateB = new Date(b.fecha_fin || b.fecha_inicio || 0).getTime();
      return dateB - dateA;
    });
    target = actList[0];
  }

  const rawDate = target.fecha_fin || target.fecha_inicio;
  const fechaStr = formatActivityDate(rawDate);
  const estadoStr = target.is_completed ? 'Completada' : 'Pendiente';

  return {
    fecha_actividad: fechaStr,
    estado_actividad: estadoStr,
    asignado_user_id: activityAssigneeUserId(target)
  };
}

/**
 * Mapa id → nombre para el informe. Misma fuente que el resto del CRM:
 * CRM_Usuarios.full_name (email solo si el nombre viene vacío).
 */
export function buildUserNameMap(
  users: Array<{ id?: string | null; full_name?: string | null; email?: string | null }> | null | undefined
): Map<string, string> {
  const map = new Map<string, string>();
  for (const user of users || []) {
    const id = typeof user?.id === 'string' ? user.id.trim() : '';
    if (!id) continue;
    const name = typeof user.full_name === 'string' ? user.full_name.trim() : '';
    const email = typeof user.email === 'string' ? user.email.trim() : '';
    map.set(id, name || email || '-');
  }
  return map;
}

export function lookupReportUserName(userMap: Map<string, string>, userId: string | null | undefined): string {
  if (!userId) return '-';
  const name = userMap.get(userId);
  if (!name || !name.trim() || name.trim() === '-') return '-';
  return name.trim();
}

/** Ids de asignado de la actividad que el informe muestra en cada fila (sin duplicar). */
export function collectActivityAssigneeIds(
  opportunities: Array<{ actividades?: unknown; actividad?: unknown }> | null | undefined
): string[] {
  const ids: string[] = [];
  const seen = new Set<string>();
  for (const item of opportunities || []) {
    const info = resolveOpportunityActivityInfo(item?.actividades ?? item?.actividad);
    const id = info.asignado_user_id;
    if (!id || seen.has(id)) continue;
    seen.add(id);
    ids.push(id);
  }
  return ids;
}

/** Tamaño de cada .in(id) al completar nombres que no vinieron en el catálogo. */
export const USER_LOOKUP_CHUNK = 200;

/**
 * Completa el mapa con los asignados que falten, en lotes.
 * No hace una consulta por oportunidad (un export de 28k filas no puede ser N+1).
 */
export async function hydrateUserNameMap(
  userMap: Map<string, string>,
  userIds: Iterable<string>,
  fetchUsersByIds: (ids: string[]) => Promise<Array<{ id?: string | null; full_name?: string | null; email?: string | null }>>
): Promise<Map<string, string>> {
  const missing: string[] = [];
  const seen = new Set<string>();
  for (const rawId of userIds) {
    const id = typeof rawId === 'string' ? rawId.trim() : '';
    if (!id || seen.has(id) || userMap.has(id)) continue;
    seen.add(id);
    missing.push(id);
  }

  for (let i = 0; i < missing.length; i += USER_LOOKUP_CHUNK) {
    const slice = missing.slice(i, i + USER_LOOKUP_CHUNK);
    const rows = await fetchUsersByIds(slice);
    for (const [id, name] of buildUserNameMap(rows)) {
      userMap.set(id, name);
    }
  }

  return userMap;
}

/**
 * Determina el ID de usuario a utilizar para filtrar los datos a exportar.
 * Si el usuario es ADMIN, puede filtrar por cualquier asesor (o ver todos si está vacío).
 * Si no es ADMIN (es asesor/vendedor), el alcance está estrictamente bloqueado a su propio ID.
 */
export function resolveExportScope(isAdmin: boolean, selectedUser: string, currentUserId?: string | null): string {
  return isAdmin ? selectedUser : (currentUserId || '');
}

export function mapOpportunityReportRow(
  item: any,
  lookups: OpportunityFlattenLookups
) {
  const getJoinedSingle = <T>(rel: T | T[]) => Array.isArray(rel) ? rel[0] : rel;
  const cuentaObj = getJoinedSingle(item.cuenta);
  const faseObj = getJoinedSingle(item.fase);
  const paisId = cuentaObj?.pais_id ?? item.pais_id;
  
  const segObj = getJoinedSingle(item.segmento);
  const segId = item.segmento_id;
  const segmentoNombre = segObj?.nombre
    || (segId ? (lookups.segmentMap.get(segId) || lookups.segmentMap.get(Number(segId)) || lookups.segmentMap.get(String(segId))) : null)
    || '-';

  const activityInfo = resolveOpportunityActivityInfo(item.actividades || item.actividad);

  const channels = resolveOpportunityContactChannels(item, lookups.contactLookups);

  return {
    ...item,
    cuenta_nombre: cuentaObj?.nombre || '-',
    correo: channels.correo,
    celular: channels.celular,
    pais_nombre: paisId ? (lookups.countryMap.get(paisId) || lookups.countryMap.get(Number(paisId)) || lookups.countryMap.get(String(paisId)) || '-') : '-',
    fase_nombre: faseObj?.nombre || '-',
    vendedor_nombre: lookups.userMap.get(item.owner_user_id) || '-',
    creador_nombre: lookups.userMap.get(item.created_by) || '-',
    segmento_nombre: segmentoNombre,
    // Canal: primero el de la cuenta (como en la app); la fase solo como respaldo.
    canal_nombre: lookups.canalMap.get(cuentaObj?.canal_id || faseObj?.canal_id) || '-',
    departamento_nombre: lookups.deptMap.get(item.departamento_id) || '-',
    ciudad_nombre: lookups.cityMap.get(item.ciudad_id) || '-',
    probabilidad: item.probabilidad ?? item.probability ?? 0,
    probability: item.probabilidad ?? item.probability ?? 0,
    razon_perdida_label: item.razon_perdida_id ? (lookups.lossReasonMap.get(item.razon_perdida_id) || item.razon_perdida) : (item.razon_perdida || '-'),
    categorias_interes: formatOpportunityCategories(item.categoria_oportunidad) || '-',
    setter: item.setter || '-',
    fecha_actividad: activityInfo.fecha_actividad,
    estado_actividad: activityInfo.estado_actividad,
    asignado_actividad: lookupReportUserName(lookups.userMap, activityInfo.asignado_user_id),
    // Fecha estimada de cierre (columna date fecha_cierre_estimada), mismo formato DD/MM/AAAA del listado.
    fecha_estimada: formatDateOnlyDMY(item.fecha_cierre_estimada) || '-',
    // Lo calcula attachPrimerContactoMinutes antes de aplanar. 0 es un valor válido.
    min_primer_contacto: item.min_primer_contacto ?? '-',
    // Fecha real de cierre: solo para Cerrada Ganada / Cerrada Perdida
    fecha_cierre: resolveOpportunityCloseDate(item) || '-',
    // URL de origen para el informe de oportunidades. Se usa una clave propia para no
    // alterar url_origen; si no hay dato (null, vacío o espacios) la celda queda vacía.
    url_origen_informe: typeof item.url_origen === 'string' ? item.url_origen.trim() : (item.url_origen ?? '')
  };
}

export interface ActivityFlattenLookups {
  userMap: Map<string, string>;
  clasificacionMap: Map<number, string>;
  subclasificacionMap: Map<number, string>;
  tipoActividadMap: Map<number, string>;
  canalMap?: Map<string, string>;
}

export function mapActivityReportRow(
  item: any,
  lookups: ActivityFlattenLookups
) {
  const getJoinedSingle = <T>(rel: T | T[]) => Array.isArray(rel) ? rel[0] : rel;
  const cuentaObj = getJoinedSingle(item.cuenta);
  const oppObj = getJoinedSingle(item.oportunidad);
  const oppCuentaObj = oppObj ? getJoinedSingle(oppObj.cuenta) : null;
  const usrObj = getJoinedSingle(item.usuario);
  const clasifObj = getJoinedSingle(item.clasificacion);
  const subclasifObj = getJoinedSingle(item.subclasificacion);
  const tipoActObj = getJoinedSingle(item.tipo_act_info);

  const cuentaNombre = cuentaObj?.nombre || oppCuentaObj?.nombre || '-';
  const oppNombre = oppObj?.nombre || '-';
  const oppFaseObj = oppObj ? getJoinedSingle(oppObj.fase) : null;
  const canalId = cuentaObj?.canal_id || oppCuentaObj?.canal_id || oppFaseObj?.canal_id || null;
  const canalNombre = canalId ? (lookups.canalMap?.get(canalId) || canalId) : '-';

  return {
    ...item,
    asunto: item.asunto || '-',
    canal_nombre: canalNombre,
    clasificacion_nombre: clasifObj?.nombre || lookups.clasificacionMap.get(item.clasificacion_id) || '-',
    subclasificacion_nombre: subclasifObj?.nombre || lookups.subclasificacionMap.get(item.subclasificacion_id) || '-',
    cuenta_nombre: cuentaNombre,
    oportunidad_nombre: oppNombre,
    oportunidad_monto: oppObj?.amount || 0,
    vendedor_nombre: usrObj?.full_name || lookups.userMap.get(item.user_id) || '-',
    estado_nombre: item.is_completed ? 'Completado' : 'No completado',
    tipo_nombre: tipoActObj?.nombre || lookups.tipoActividadMap.get(item.tipo_actividad_id) || item.tipo_actividad || '-',
    descripcion: item.descripcion || '-'
  };
}

/**
 * Máximo de filas que PostgREST/Supabase devuelve por petición (max-rows = 1000).
 * Si se piden bloques más grandes el servidor igual responde 1000 y el bucle creía que era el último bloque,
 * por eso el Excel se quedaba en 1000 filas.
 */
export const POSTGREST_MAX_ROWS = 1000;

/**
 * Ejecuta una consulta PostgREST de Supabase por bloques (chunking) consecutivos.
 * Previene que respuestas gigantes (e.g. 75.000 actividades o 68.000 oportunidades)
 * excedan los buffers de Cloudflare o PostgREST (50k filas), evitando el fallo
 * 'SyntaxError: Unterminated string in JSON'.
 * Los bloques se limitan a POSTGREST_MAX_ROWS y se avanza según las filas recibidas.
 */
export async function fetchAllInChunks(
  baseQuery: any,
  batchSize: number = POSTGREST_MAX_ROWS,
  onProgress?: (totalFetched: number) => void
): Promise<any[]> {
  const allData: any[] = [];
  const size = Math.max(1, Math.min(batchSize || POSTGREST_MAX_ROWS, POSTGREST_MAX_ROWS));
  let from = 0;

  while (true) {
    const to = from + size - 1;
    const { data: chunk, error } = await baseQuery.range(from, to);
    if (error) throw error;

    if (!chunk || chunk.length === 0) {
      break;
    }

    allData.push(...chunk);

    if (onProgress) {
      onProgress(allData.length);
    }

    // Bloque incompleto = último bloque. Si viene lleno se sigue pidiendo.
    if (chunk.length < size) {
      break;
    }
    from += chunk.length;
  }

  return allData;
}
