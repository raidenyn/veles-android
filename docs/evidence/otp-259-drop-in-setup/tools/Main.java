package local.probe.dropper;
import android.app.Activity; import android.bluetooth.*; import android.bluetooth.le.*; import android.content.Intent;
import android.os.*; import android.util.Log; import android.view.WindowManager; import java.util.*;
public class Main extends Activity {
  static final String T="DROPPER";
  static UUID u(String s){return UUID.fromString("8e40"+s+"-8f3c-4d1a-b64a-8e3c9b0d2a51");}
  static final UUID CCCD=UUID.fromString("00002902-0000-1000-8000-00805f9b34fb");
  BluetoothGattServer server; BluetoothLeAdvertiser adv; Handler h=new Handler(Looper.getMainLooper());
  int drop,extra,times; int seen=0;
  AdvertiseCallback cb=new AdvertiseCallback(){
    public void onStartSuccess(AdvertiseSettings s){Log.i(T,"advertising");}
    public void onStartFailure(int e){Log.i(T,"advertise failed "+e);} };
  protected void onCreate(Bundle b){super.onCreate(b);getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);start(getIntent());}
  protected void onNewIntent(Intent i){super.onNewIntent(i);stop();h.postDelayed(()->start(i),500);}
  protected void onDestroy(){super.onDestroy();stop();}
  void stop(){h.removeCallbacksAndMessages(null);try{if(adv!=null)adv.stopAdvertising(cb);}catch(Exception e){} if(server!=null){server.close();server=null;}}
  void start(Intent i){
    drop=i.getIntExtra("drop",-1);extra=i.getIntExtra("extra",0);times=i.getIntExtra("times",1<<30);seen=0;
    BluetoothManager m=getSystemService(BluetoothManager.class);
    server=m.openGattServer(this,new BluetoothGattServerCallback(){
      public void onConnectionStateChange(BluetoothDevice d,int st,int ns){
        Log.i(T,"state status="+st+" new="+ns);
        if(ns==BluetoothProfile.STATE_CONNECTED) h.post(()->{ if(drop>=0&&++seen<=times) h.postDelayed(()->{ if(server==null)return; Log.i(T,"dropping"); server.connect(d,false); server.cancelConnection(d);},drop);});
      }
      public void onServiceAdded(int st,BluetoothGattService s){Log.i(T,"service added "+st);advertise(m);}
      public void onMtuChanged(BluetoothDevice d,int mtu){Log.i(T,"mtu "+mtu);}
      public void onDescriptorWriteRequest(BluetoothDevice d,int r,BluetoothGattDescriptor x,boolean p,boolean rn,int o,byte[] v){boolean mute=drop>=0&&seen<=times;Log.i(T,"cccd write mute="+mute);if(rn&&!mute)server.sendResponse(d,r,0,0,null);}
      public void onDescriptorReadRequest(BluetoothDevice d,int r,int o,BluetoothGattDescriptor x){server.sendResponse(d,r,0,0,new byte[]{0,0});}
    });
    BluetoothGattService s=new BluetoothGattService(u("0000"),BluetoothGattService.SERVICE_TYPE_PRIMARY);
    s.addCharacteristic(new BluetoothGattCharacteristic(u("0001"),BluetoothGattCharacteristic.PROPERTY_WRITE_NO_RESPONSE,BluetoothGattCharacteristic.PERMISSION_WRITE));
    BluetoothGattCharacteristic n=new BluetoothGattCharacteristic(u("0002"),BluetoothGattCharacteristic.PROPERTY_NOTIFY,0);
    n.addDescriptor(new BluetoothGattDescriptor(CCCD,BluetoothGattDescriptor.PERMISSION_READ|BluetoothGattDescriptor.PERMISSION_WRITE)); s.addCharacteristic(n);
    for(int k=0;k<extra;k++) s.addCharacteristic(new BluetoothGattCharacteristic(u(String.format("%04x",0x100+k)),BluetoothGattCharacteristic.PROPERTY_READ,BluetoothGattCharacteristic.PERMISSION_READ));
    Log.i(T,"start drop="+drop+" extra="+extra+" times="+times+" add="+server.addService(s));
  }
  void advertise(BluetoothManager m){
    adv=m.getAdapter().getBluetoothLeAdvertiser();
    adv.startAdvertising(new AdvertiseSettings.Builder().setAdvertiseMode(2).setTxPowerLevel(3).setConnectable(true).setTimeout(0).build(),
      new AdvertiseData.Builder().addServiceUuid(new ParcelUuid(u("0000"))).build(),cb);
  }
}
