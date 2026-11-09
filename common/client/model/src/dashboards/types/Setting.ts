export type SettingCitation = {
  sourceName: string;
  sourceUrl: string;
  sourceIcon?: string;
};

export type SettingInfo = {
  title?: string;
  subtitle?: string;
  icon?: string;
  description?: string;
  codeExample?: string;
  citations?: readonly SettingCitation[];
};
