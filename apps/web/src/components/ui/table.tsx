import type { ReactNode, TdHTMLAttributes, ThHTMLAttributes } from 'react';
import { cn } from '@/lib/cn';

/**
 * Tabla con desplazamiento horizontal propio para no romper el ancho de página.
 * `relative` hace que los textos sr-only (posición absoluta) queden dentro del
 * desplazamiento; sin él ensanchaban la página en el celular.
 * Con `maxHeight` la tabla también se desplaza en vertical dentro de su caja,
 * con el encabezado fijo: la barra horizontal queda a la vista sin bajar hasta
 * el final de la lista.
 */
export function Table({
  children,
  minWidth = '48rem',
  maxHeight,
  className,
}: {
  children: ReactNode;
  minWidth?: string;
  maxHeight?: string;
  className?: string;
}) {
  return (
    <div
      className={cn(
        'relative overflow-x-auto rounded-lg border border-line bg-surface',
        maxHeight && 'overflow-y-auto overscroll-contain [&_thead_th]:sticky [&_thead_th]:top-0 [&_thead_th]:z-10 [&_thead_th]:bg-surface-2',
        className,
      )}
      style={maxHeight ? { maxHeight } : undefined}
    >
      <table className="w-full border-collapse text-left text-sm" style={{ minWidth }}>
        {children}
      </table>
    </div>
  );
}

export function Th({ className, ...props }: ThHTMLAttributes<HTMLTableCellElement>) {
  return <th scope="col" className={cn('border-b border-line bg-surface-2/60 px-3 py-2.5 font-medium text-muted', className)} {...props} />;
}

export function Td({ className, ...props }: TdHTMLAttributes<HTMLTableCellElement>) {
  return <td className={cn('border-b border-line px-3 py-2.5 align-middle', className)} {...props} />;
}

export function EmptyRow({ colSpan, children }: { colSpan: number; children: ReactNode }) {
  return (
    <tr>
      <td colSpan={colSpan} className="px-3 py-10 text-center text-muted">
        {children}
      </td>
    </tr>
  );
}
