import { Column, CreateDateColumn, Entity, Index, PrimaryGeneratedColumn, UpdateDateColumn } from 'typeorm';

/** Longueurs maximales des champs d'un rôle */
export const ROLE_NAME_MAX = 60;
export const ROLE_DESCRIPTION_MAX = 300;

/**
 * Rôle personnalisé de l'équipe d'une marque : une liste de permissions du catalogue
 * (modules/access/permissions.ts). Les rôles intégrés (Administrateur, Support) ne sont pas stockés.
 */
@Entity('staff_roles')
@Index('IDX_staff_roles_tenant', ['tenantId'])
export class StaffRole {
  @PrimaryGeneratedColumn('uuid') id!: string;
  @Column('uuid') tenantId!: string;
  @Column({ type: 'varchar', length: ROLE_NAME_MAX }) name!: string;
  @Column({ type: 'varchar', length: ROLE_DESCRIPTION_MAX, nullable: true }) description?: string | null;
  @Column('jsonb', { default: [] }) permissions!: string[];
  @Column('uuid', { nullable: true }) createdById?: string | null;
  @CreateDateColumn({ type: 'timestamptz' }) createdAt!: Date;
  @UpdateDateColumn({ type: 'timestamptz' }) updatedAt!: Date;
}

export const ACCESS_ENTITIES = [StaffRole];
