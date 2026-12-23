import { DocumentType } from "../../db/models/index.ts";
import type { DocumentTypeItem } from "../../interfaces/document-type.interface.ts";

// Catalog for the document type selector (DNI, Pasaporte, ...). The number must have between minSize and maxSize
// characters; size (= maxSize) is kept for clients that still read it.
export async function list(): Promise<DocumentTypeItem[]> {
    const types = await DocumentType.findAll({
        attributes: ['id', 'name', 'minSize', 'size', 'description'],
        order: [['name', 'ASC']],
    });
    return types.map(({ id, name, minSize, size, description }) => ({ id, name, minSize, maxSize: size, size, description }));
}
