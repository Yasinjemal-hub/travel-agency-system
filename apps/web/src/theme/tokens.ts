import type { ThemeConfig } from 'antd';

/** One place for the visual language. CSS variables in styles.css mirror these values. */
export const colors = {
  navy: '#0B1F3A', // sidebar, headings
  primary: '#123B72', // deep navy blue: primary actions
  sky: '#38BDF8', // secondary: highlights, links on dark
  orange: '#F97316', // travel orange: the one accent (primary call to action)
  bg: '#F6F8FB',
  surface: '#FFFFFF',
  border: '#E3E8EF',
  text: '#1B2B41',
  muted: '#64748B',
  success: '#16A34A',
  warning: '#D97706',
  danger: '#DC2626',
} as const;

export const radius = { control: 10, card: 14 } as const;

export const FONT_STACK = "'Inter', -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif";

export const antdTheme: ThemeConfig = {
  token: {
    colorPrimary: colors.primary,
    colorInfo: colors.primary,
    colorSuccess: colors.success,
    colorWarning: colors.warning,
    colorError: colors.danger,
    colorLink: colors.primary,
    colorText: colors.text,
    colorBgLayout: colors.bg,
    colorBorder: colors.border,
    borderRadius: radius.control,
    borderRadiusLG: radius.card,
    fontFamily: FONT_STACK,
    controlHeight: 40,
  },
  components: {
    Button: { fontWeight: 600, controlHeight: 40, primaryShadow: 'none' },
    Input: { controlHeight: 40 },
    Select: { controlHeight: 40 },
    DatePicker: { controlHeight: 40 },
    Card: { borderRadiusLG: radius.card },
    Table: { headerBg: '#F3F6FA', headerColor: '#44546A', headerSplitColor: 'transparent', rowHoverBg: '#F8FAFD', borderColor: colors.border },
    Tabs: { itemSelectedColor: colors.primary, inkBarColor: colors.orange },
    Menu: { itemBorderRadius: 10 },
  },
};
