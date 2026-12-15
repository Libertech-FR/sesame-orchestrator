import { IdentityLifecycleDefault } from './../_enums/lifecycle.enum';
import { inetOrgPerson, inetOrgPersonSchema } from './_parts/inetOrgPerson.part';
import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Document, Schema as MongooseSchema, Types } from 'mongoose';
import { AbstractSchema } from '~/_common/abstracts/schemas/abstract.schema';
import { IdentityState } from '../_enums/states.enum';
import { AdditionalFieldsPart, AdditionalFieldsPartSchema } from './_parts/additionalFields.part.schema';
import { InitStatesEnum } from '~/management/identities/_enums/init-state.enum';
import { InitInfoPart, InitInfoPartSchema } from '~/management/identities/_schemas/_parts/init-info.part.schema';
import { MixedValue } from '~/_common/types/mixed-value.type';
import { AutoIncrementPlugin } from '~/_common/plugins/mongoose/auto-increment.plugin';
import { AutoIncrementPluginOptions } from '~/_common/plugins/mongoose/auto-increment.interface';
import { DataStatusEnum } from '~/management/identities/_enums/data-status';
import { historyPlugin } from '~/_common/plugins/mongoose/history.plugin';

export type IdentitiesDocument = Identities & Document;

@Schema({ versionKey: false, minimize: false })
export class Identities extends AbstractSchema {
  @Prop({ type: Number, enum: IdentityState, default: IdentityState.TO_CREATE })
  public state: IdentityState;

  @Prop({ type: String, default: IdentityLifecycleDefault.OFFICIAL })
  public lifecycle: IdentityLifecycleDefault | string;

  @Prop({ type: Number, enum: DataStatusEnum, default: DataStatusEnum.NOTINITIALIZED })
  public dataStatus: DataStatusEnum;

  @Prop({ type: Boolean, default: false })
  public deletedFlag: boolean;

  @Prop({ type: Boolean, default: false })
  public ignoreLifecycle: boolean;

  @Prop({ type: [Types.ObjectId], default: [] })
  public ignoreFusion: Types.ObjectId[];

  @Prop({ type: inetOrgPersonSchema, required: true })
  public inetOrgPerson: inetOrgPerson;

  @Prop({ type: AdditionalFieldsPartSchema, required: false, default: {} })
  public additionalFields: AdditionalFieldsPart;

  @Prop({ type: String })
  public fingerprint: string;

  @Prop({ type: Date })
  public lastSync?: Date;

  @Prop({ type: Date, default: null })
  public lastBackendSync: Date;

  @Prop({ type: Date, default: null })
  public lastLifecycleUpdate: Date;

  @Prop({ type: Date, default: null })
  public passwordUsageExpiresAt?: Date | null;

  @Prop({ type: [Number], default: [] })
  public passwordUsageReminderSentDays?: number[];

  @Prop({ type: Date, default: null })
  public passwordUsageReminderLastSentAt?: Date | null;

  @Prop({ type: Number, enum: InitStatesEnum, default: InitStatesEnum.NOSENT })
  public initState: InitStatesEnum;

  @Prop({ type: InitInfoPartSchema, default: {} })
  public initInfo: InitInfoPart;

  @Prop({
    type: Object,
  })
  public customFields?: { [key: string]: MixedValue };

  //pour les identités fusionnées ont met les deux identités sources
  @Prop({ type: Types.ObjectId, required: false, default: null })
  public srcFusionId: Types.ObjectId;

  //pour les identités qui on servit à une fusion on met la destination (la nouvelle identité fusionnée)
  @Prop({ type: Types.ObjectId, required: false })
  public destFusionId: Types.ObjectId;

  @Prop({ type: String, required: false, default: null })
  public primaryEmployeeNumber: string;
}

// Type explicite : l'inférence de mongoose 9 dépasse la profondeur max lors de l'émission des .d.ts (TS2589)
export const IdentitiesSchema: MongooseSchema<Identities> = SchemaFactory.createForClass(Identities)
  .plugin(historyPlugin, {
    collectionName: Identities.name,
    ignoredFields: ['lastSync', 'fingerprint'],
  })
  .plugin(AutoIncrementPlugin, <AutoIncrementPluginOptions>{
    incrementBy: 1,
    field: 'inetOrgPerson.employeeNumber',
    startAt: 1,
    type: 'array',
    rules: (ctx) => {
      return ctx.inetOrgPerson.employeeType === 'LOCAL';
    },
  })
  .index({ 'inetOrgPerson.employeeNumber': 1, 'inetOrgPerson.employeeType': 1 }, { unique: true })
  .index({ initState: 1, 'initInfo.initDate': 1, deletedFlag: 1 });
