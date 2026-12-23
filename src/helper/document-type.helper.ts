import type { DocumentTypeAttributes } from '../interfaces/models/document-type.interface.ts';
import HttpError from '../utils/http-error.ts';

// Attributes needed to check a document number against its type.
export const DOCUMENT_SIZE_ATTRIBUTES = ['id', 'name', 'minSize', 'size'] as const;

type SizedType = Pick<DocumentTypeAttributes, 'name' | 'minSize' | 'size'>;

// The document number must have between "minSize" and "size" (the maximum) characters: DNI 8–8, Pasaporte 6–12, ...
export function checkDocumentSize(document: string, type: SizedType): void {
    if (document.length >= type.minSize && document.length <= type.size) return;
    throw new HttpError(400, type.minSize === type.size
        ? `${type.name} debe tener ${type.size} caracteres`
        : `${type.name} debe tener entre ${type.minSize} y ${type.size} caracteres`);
}
