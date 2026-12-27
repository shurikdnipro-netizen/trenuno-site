// Веб-частина Firebase у мобільному застосунку не потрібна: сповіщення надсилає сама система телефона.
const no = () => {
  throw new Error('firebase web is not used');
};
export { no as deleteToken, no as getMessaging, no as getToken, no as isSupported, no as onMessage, no as onRegistered, no as onUnregistered, no as register, no as unregister };
