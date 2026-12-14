/**
 * The height cap for an Astryx DropdownMenu, passed as its `menuMaxHeight`: ten 44px rows
 * (the theme's --size-element-md), so a menu of eight rows with a group heading and a
 * divider shows whole. Astryx caps a menu at 300px, sized for its own 36px rows, and puts
 * that cap on both the menu and the popup layer that holds it (the layer's placement reads
 * it). The theme can raise the menu's cap but has no key for the layer's, so the cap is a
 * prop: `menuMaxHeight` raises both, and Astryx still bounds them by the viewport. A menu
 * taller than this scrolls inside its own box.
 */
export const MENU_MAX_HEIGHT = 10 * 44;
