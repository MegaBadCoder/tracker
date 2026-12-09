/** Заголовок, которым запросы этой вкладки помечаются для бэкенда. */
export const CLIENT_ID_HEADER = 'X-Client-Id'

/** Идентификатор текущей вкладки: бэкенд возвращает его в `originClientId` событий, вызванных её запросами. */
export const CLIENT_ID = crypto.randomUUID()
