import { configureStore, createSlice } from "@reduxjs/toolkit";

const auth = createSlice({
  name: "auth",
  initialState: { status: "unknown" },
  reducers: {},
});

export const store = configureStore({ reducer: { auth: auth.reducer } });
export type RootState = ReturnType<typeof store.getState>;
export type AppDispatch = typeof store.dispatch;
