# Light Novel settings references

These are settings for chapters opened inside the Light Novels reader. Books retains its separate EPUB and PDF settings.

- Readest: [custom font import and selection](https://github.com/readest/readest/blob/146772a0728bc5907dcfe4dab6e5f63a22ed322f/apps/readest-app/src/components/settings/CustomFonts.tsx#L67-L101), [paragraph spacing, word and letter spacing, and first-line indent](https://github.com/readest/readest/blob/146772a0728bc5907dcfe4dab6e5f63a22ed322f/apps/readest-app/src/components/settings/LayoutPanel.tsx#L623-L681), and [side margins](https://github.com/readest/readest/blob/146772a0728bc5907dcfe4dab6e5f63a22ed322f/apps/readest-app/src/components/settings/LayoutPanel.tsx#L731-L746).
- LNReader: [reading padding, font picker and optional chapter progress percentage](https://github.com/LNReader/lnreader/blob/669160a49b50602f7e42588a07d55e49b302cb86/src/screens/reader/components/ReaderBottomSheet/ReaderBottomSheet.tsx#L51-L108) and [the pale gray reading palette](https://github.com/LNReader/lnreader/blob/669160a49b50602f7e42588a07d55e49b302cb86/src/utils/constants/readerConstants.ts#L3-L13).

TSUGI keeps its own visual styling, supported file sizes, slider ranges, and local font library. Its progress meter is display-only, and uploaded files are not bundled or synced. These references do not imply full feature parity or a copied implementation.
