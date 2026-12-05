export type ChangeStatus = "A" | "M" | "D" | "R" | "T" | "U" | "?";

export interface ChangeFile {
	path: string;
	previousPath?: string;
	status: ChangeStatus;
	added?: number;
	deleted?: number;
}

export interface ChangeFolder {
	folder: string;
	files: ChangeFile[];
	message?: string;
}

export interface FilePreview {
	patch?: string;
	message?: string;
}
