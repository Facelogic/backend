import type { Model, NonAttribute, Optional } from 'sequelize';
import type { GuardianInstance } from './guardian.interface.ts';
import type { PickupCodeInstance } from './pickup-code.interface.ts';
import type { StudentInstance } from './student.interface.ts';
import type { UserInstance } from './user.interface.ts';

export interface DocumentTypeAttributes {
    id: string;
    name: string;
    minSize: number; // minimum length of the document number
    size: number; // maximum length of the document number
    description: string | null;
    createdAt: Date;
    updatedAt: Date;
}

export type DocumentTypeCreationAttributes = Optional<DocumentTypeAttributes, 'id' | 'minSize' | 'description' | 'createdAt' | 'updatedAt'>;

export interface DocumentTypeInstance extends Model<DocumentTypeAttributes, DocumentTypeCreationAttributes>, DocumentTypeAttributes {
    users?: NonAttribute<UserInstance[]>;
    students?: NonAttribute<StudentInstance[]>;
    guardians?: NonAttribute<GuardianInstance[]>;
    pickupCodes?: NonAttribute<PickupCodeInstance[]>;
}
