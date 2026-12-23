import { DataTypes, type Sequelize } from 'sequelize';
import type { Models } from './index.ts';
import type { DocumentTypeAttributes, DocumentTypeInstance } from '../../interfaces/models/document-type.interface.ts';

export default function defineDocumentType(sequelize: Sequelize) {
    const DocumentType = sequelize.define<DocumentTypeInstance, Omit<DocumentTypeAttributes, 'createdAt' | 'updatedAt'>>(
        'DocumentType',
        {
            id: { type: DataTypes.UUID, primaryKey: true, defaultValue: DataTypes.UUIDV4 },
            name: { type: DataTypes.STRING(60), allowNull: false, unique: true },
            minSize: { type: DataTypes.SMALLINT, allowNull: false },
            size: { type: DataTypes.SMALLINT, allowNull: false }, // maximum length
            description: DataTypes.STRING(255),
        },
        { tableName: 'DocumentType' },
    );

    return Object.assign(DocumentType, {
        associate(models: Models) {
            DocumentType.hasMany(models.User, { foreignKey: 'documentTypeId', as: 'users' });
            DocumentType.hasMany(models.Student, { foreignKey: 'documentTypeId', as: 'students' });
            DocumentType.hasMany(models.Guardian, { foreignKey: 'documentTypeId', as: 'guardians' });
            DocumentType.hasMany(models.PickupCode, { foreignKey: 'recipientDocumentTypeId', as: 'pickupCodes' });
        },
    });
}
