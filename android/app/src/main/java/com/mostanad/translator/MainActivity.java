package com.mostanad.translator;

import android.os.Bundle;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(OfflineTranslatorPlugin.class);
        super.onCreate(savedInstanceState);
    }
}
