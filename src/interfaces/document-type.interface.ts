export interface DocumentTypeItem {
    id: string;
    name: string;
    minSize: number; // minimum length of the number
    maxSize: number; // maximum length of the number
    size: number; // = maxSize (kept for older clients)
    description: string | null;
}
