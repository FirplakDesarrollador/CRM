import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  hasUsableLeadCategory,
  resolveLeadCategory,
} from '../supabase/functions/wordpress-lead-intake/categoryInference';

describe('resolveLeadCategory', () => {
  it('conserva una categoría válida tal como llega, sin reordenar ni recortar', () => {
    expect(resolveLeadCategory({ categoria: 'Baños' })).toBe('Baños');
    expect(resolveLeadCategory({ categoria: '  Baños  ' })).toBe('  Baños  ');
    expect(resolveLeadCategory({ categoria: 'Baños, -' })).toBe('Baños, -');
    expect(resolveLeadCategory({ categoria: 'Hidromasajes/Jacuzzis y Tinas' })).toBe(
      'Hidromasajes/Jacuzzis y Tinas',
    );
    expect(resolveLeadCategory({
      categoria: ['Hidromasajes', 'Baños'],
      url_origen: 'https://www.firplak.com/categoria-producto/banos/',
    })).toBe('Hidromasajes, Baños');
    expect(resolveLeadCategory({ categoria: [' Cocinas ', 'Baños'] })).toBe(' Cocinas , Baños');
    expect(resolveLeadCategory({ categoria: ['-', 'Cocinas'] })).toBe('-, Cocinas');
  });

  it('infiere cuando la categoría llega vacía, en blanco o solo con guiones', () => {
    const url = 'https://www.firplak.com/categoria-producto/jacuzzis-e-hidromasajes/';
    expect(resolveLeadCategory({ categoria: null, url_origen: url })).toBe('Hidromasajes');
    expect(resolveLeadCategory({ categoria: undefined, url_origen: url })).toBe('Hidromasajes');
    expect(resolveLeadCategory({ categoria: '', url_origen: url })).toBe('Hidromasajes');
    expect(resolveLeadCategory({ categoria: '   ', url_origen: url })).toBe('Hidromasajes');
    expect(resolveLeadCategory({ categoria: '-', url_origen: url })).toBe('Hidromasajes');
    expect(resolveLeadCategory({ categoria: ' - ', url_origen: url })).toBe('Hidromasajes');
    expect(resolveLeadCategory({ categoria: '-, -', url_origen: url })).toBe('Hidromasajes');
    expect(resolveLeadCategory({ categoria: ['-', ''], url_origen: url })).toBe('Hidromasajes');
    expect(resolveLeadCategory({ categoria: [' - ', '   '], url_origen: url })).toBe('Hidromasajes');
    expect(resolveLeadCategory({ categoria: [], url_origen: url })).toBe('Hidromasajes');
  });

  it('infiere Hidromasajes, Baños y Cocinas desde los ejemplos de la web', () => {
    expect(resolveLeadCategory({
      url_origen: 'https://www.firplak.com/categoria-producto/jacuzzis-e-hidromasajes/',
    })).toBe('Hidromasajes');
    expect(resolveLeadCategory({
      url_origen: 'https://www.firplak.com/categoria-producto/banos/mesones-para-lavamanos/',
    })).toBe('Baños');
    expect(resolveLeadCategory({
      url_origen: 'https://www.firplak.com/producto/combo-lavamanos-oslo-mueble-polock-48x38cm/',
    })).toBe('Baños');
    expect(resolveLeadCategory({
      url_origen: 'https://www.google.com/',
      nombre: 'Baños - Ronald Duarte - RE',
    })).toBe('Baños');
    expect(resolveLeadCategory({ nombre: 'Hidromasaje - Claudia Marti - RE' })).toBe('Hidromasajes');
    expect(resolveLeadCategory({ nombre: 'Lead Web - Cocina Integral' })).toBe('Cocinas');
  });

  it('usa el fallback cuando la URL es ruido y el nombre no trae producto', () => {
    expect(resolveLeadCategory({
      url_origen: 'https://www.firplak.com/descarga-de-catalogos/',
      nombre: 'VENTURA BATRES',
    })).toBe('Deseo contactar un asesor');
    expect(resolveLeadCategory({ url_origen: 'https://www.firplak.com/mi-cuenta/' })).toBe(
      'Deseo contactar un asesor',
    );
    expect(resolveLeadCategory({ url_origen: 'https://www.firplak.com/wp-admin/' })).toBe(
      'Deseo contactar un asesor',
    );
    expect(resolveLeadCategory({ url_origen: 'https://www.firplak.com/finalizar-compra/' })).toBe(
      'Deseo contactar un asesor',
    );
    expect(resolveLeadCategory({ url_origen: 'https://www.firplak.com/proteccion-de-datos/' })).toBe(
      'Deseo contactar un asesor',
    );
    expect(resolveLeadCategory({})).toBe('Deseo contactar un asesor');
  });

  it('prioriza url, luego nombre y al final comentarios, y no mezcla fuentes', () => {
    expect(resolveLeadCategory({
      url_origen: 'https://www.firplak.com/categoria-producto/jacuzzis-e-hidromasajes/',
      nombre: 'Lead Web - Cocina Integral',
      comentarios: 'quiero un lavadero',
    })).toBe('Hidromasajes');
    expect(resolveLeadCategory({
      url_origen: 'https://www.google.com/search?q=jacuzzi',
      nombre: 'Lead Web - Cocina Integral',
      comentarios: 'lavadero',
    })).toBe('Cocinas');
    expect(resolveLeadCategory({
      url_origen: 'https://www.firplak.com/mi-cuenta/?q=jacuzzi',
      nombre: 'VENTURA BATRES',
      comentarios: 'Necesito un inodoro',
    })).toBe('Baños');
  });

  it('junta las categorías de la misma fuente en el orden canónico', () => {
    expect(resolveLeadCategory({
      nombre: 'quiero cocina y también un jacuzzi con accesorio',
    })).toBe('Cocinas, Hidromasajes, Accesorios');
    expect(resolveLeadCategory({
      url_origen: 'https://www.firplak.com/categoria-producto/cocinas-y-labores/',
    })).toBe('Cocinas, Zona de Labores');
    expect(resolveLeadCategory({
      comentarios: 'carpintería y grifería para el lavaplatos',
    })).toBe('Baños, Cocinas, Carpintería de obras');
  });

  it('reconoce el resto de palabras clave, sin tildes y con la URL decodificada', () => {
    expect(resolveLeadCategory({ nombre: 'Sauna y turco' })).toBe('Hidromasajes');
    expect(resolveLeadCategory({ nombre: 'proyecto hidro' })).toBe('Hidromasajes');
    expect(resolveLeadCategory({ nombre: 'hidros para el spa' })).toBe('Hidromasajes');
    expect(resolveLeadCategory({ nombre: 'tina de hidromasaje' })).toBe('Hidromasajes');
    expect(resolveLeadCategory({ nombre: 'ducha y sanitario' })).toBe('Baños');
    expect(resolveLeadCategory({ nombre: 'Grifería para el orinal' })).toBe('Baños');
    expect(resolveLeadCategory({ comentarios: 'lavaplatos de la cocina' })).toBe('Cocinas');
    expect(resolveLeadCategory({ nombre: 'lavadero de ropas' })).toBe('Zona de Labores');
    expect(resolveLeadCategory({ nombre: 'lavarropas' })).toBe('Zona de Labores');
    expect(resolveLeadCategory({ nombre: 'Carpintería de la obra' })).toBe('Carpintería de obras');
    expect(resolveLeadCategory({ nombre: 'accesorios de instalación' })).toBe('Accesorios');
    expect(resolveLeadCategory({
      url_origen: 'https://www.firplak.com/categoria-producto/ba%C3%B1os/',
    })).toBe('Baños');
  });

  it('no toma hidro, tina, spa ni baño cuando van dentro de otra palabra', () => {
    expect(resolveLeadCategory({ nombre: 'central hidroeléctrica' })).toBe('Deseo contactar un asesor');
    expect(resolveLeadCategory({ nombre: 'Valentina Cristina' })).toBe('Deseo contactar un asesor');
    expect(resolveLeadCategory({ nombre: 'transparencia del proceso' })).toBe('Deseo contactar un asesor');
    expect(resolveLeadCategory({ nombre: 'Urbano Pérez' })).toBe('Deseo contactar un asesor');
  });

  it('no lanza si la URL trae un escape inválido y sigue leyendo el resto', () => {
    expect(() => resolveLeadCategory({
      url_origen: 'https://www.firplak.com/categoria-producto/jacuzzis-e-hidromasajes/%',
    })).not.toThrow();
    expect(resolveLeadCategory({
      url_origen: 'https://www.firplak.com/categoria-producto/jacuzzis-e-hidromasajes/%',
    })).toBe('Hidromasajes');
    expect(resolveLeadCategory({ url_origen: '%' })).toBe('Deseo contactar un asesor');
  });

  it('marca como vacías solo las categorías nulas, en blanco o guion', () => {
    expect(hasUsableLeadCategory(null)).toBe(false);
    expect(hasUsableLeadCategory(undefined)).toBe(false);
    expect(hasUsableLeadCategory('')).toBe(false);
    expect(hasUsableLeadCategory('   ')).toBe(false);
    expect(hasUsableLeadCategory('-')).toBe(false);
    expect(hasUsableLeadCategory(' - ')).toBe(false);
    expect(hasUsableLeadCategory('-, -')).toBe(false);
    expect(hasUsableLeadCategory(['-', ''])).toBe(false);
    expect(hasUsableLeadCategory('Baños')).toBe(true);
    expect(hasUsableLeadCategory('Baños, -')).toBe(true);
    expect(hasUsableLeadCategory(['Hidromasajes', '-'])).toBe(true);
    expect(hasUsableLeadCategory('Deseo contactar un asesor')).toBe(true);
  });
});

describe('wordpress-lead-intake usa la categoría resuelta', () => {
  const edge = readFileSync(
    path.join(process.cwd(), 'supabase', 'functions', 'wordpress-lead-intake', 'index.ts'),
    'utf8',
  );

  it('calcula la categoría una vez y la usa al crear y al monto mínimo', () => {
    expect(edge).toContain('resolveLeadCategory');
    expect(edge).toContain('categoriaAplicada');
    expect(edge).toMatch(/resolveLeadMinimumAmount\(\s*categoriaAplicada/);
    expect(edge).toMatch(/categoria_oportunidad:\s*categoriaAplicada/);
    expect(edge).toContain('categoria_aplicada');
    expect(edge).not.toMatch(/Array\.isArray\(body\.oportunidad\?\.categoria_oportunidad\)/);
  });

  it('en el duplicado lee la categoría y solo la completa si está vacía o es un guion', () => {
    expect(edge).toMatch(
      /select\("id, nombre, comentarios, owner_user_id, created_at, categoria_oportunidad"\)/,
    );
    expect(edge).toContain('hasUsableLeadCategory(existingOp.categoria_oportunidad)');
    expect(edge).toMatch(
      /if\s*\(\s*completarCategoria\s*\)\s*\{[^}]*oppPatch\.categoria_oportunidad\s*=\s*categoriaAplicada/s,
    );
  });
});
