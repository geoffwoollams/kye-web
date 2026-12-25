// The small part of the UnityEngine classes that the game's scripts use, enough to run its rules without Unity.
using System;
using System.Collections;
using System.Collections.Generic;
using System.Linq;
using System.Reflection;

namespace System
{
    // Used for the respawn place. Draws from the shared numbers instead.
    public class Random
    {
        public int Next(int min, int max) => UnityEngine.Random.Range(min, max);
    }
}

namespace UnityEngine
{
    public static class World
    {
        public static readonly List<Object> Doomed = new();
        public static readonly List<MonoBehaviour> Starting = new();
        public static readonly List<(int type, int x, int y)> Events = new();

        public static void Flush()
        {
            foreach (var o in Doomed)
            {
                if (o is GameObject g)
                {
                    g.transform.SetParent(null);
                    foreach (var c in g.Components) c.Destroyed = true;
                }
                o.Destroyed = true;
            }
            Doomed.Clear();
        }

        public static void RunStarts()
        {
            for (int i = 0; i < Starting.Count; i++) Methods.Call(Starting[i], "Start");
            Starting.Clear();
        }
    }

    public static class Methods
    {
        static readonly Dictionary<(Type, string), MethodInfo> Cache = new();
        public static void Call(object o, string name)
        {
            var key = (o.GetType(), name);
            if (!Cache.TryGetValue(key, out var m))
                Cache[key] = m = key.Item1.GetMethod(name, BindingFlags.Instance | BindingFlags.Public | BindingFlags.NonPublic, Type.EmptyTypes);
            m?.Invoke(o, null);
        }
        static readonly Dictionary<Type, FieldInfo[]> Fields = new();
        public static FieldInfo[] Public(Type t)
        {
            if (!Fields.TryGetValue(t, out var f))
                Fields[t] = f = t.GetFields(BindingFlags.Instance | BindingFlags.Public).Where(x => x.DeclaringType.Namespace != "UnityEngine").ToArray();
            return f;
        }
    }

    public class Object
    {
        public bool Destroyed;
        string ownName = "";
        public string name
        {
            get => this is Component c && c.gameObject is not null ? c.gameObject.ownName : ownName;
            set => ownName = value;
        }
        public static bool operator ==(Object a, Object b)
        {
            bool na = a is null || a.Destroyed, nb = b is null || b.Destroyed;
            return na || nb ? na && nb : ReferenceEquals(a, b);
        }
        public static bool operator !=(Object a, Object b) => !(a == b);
        public static implicit operator bool(Object o) => o != null;
        public override bool Equals(object o) => ReferenceEquals(this, o);
        public override int GetHashCode() => System.Runtime.CompilerServices.RuntimeHelpers.GetHashCode(this);

        public static void Destroy(Object o) { if (o != null) World.Doomed.Add(o); }
        public static GameObject Instantiate(GameObject prefab) => Instantiate(prefab, Vector3.zero, prefab.transform.rotation, null);
        public static GameObject Instantiate(GameObject prefab, Vector3 position, Quaternion rotation) => Instantiate(prefab, position, rotation, null);
        public static GameObject Instantiate(GameObject prefab, Vector3 position, Quaternion rotation, Transform parent)
        {
            if (prefab.name == "SplodeEffect") World.Events.Add((1, (int)position.x, (int)position.y));
            if (prefab.name == "kyeGhost") World.Events.Add((2, (int)position.x, (int)position.y));
            var g = new GameObject { name = prefab.name + "(Clone)" };
            g.transform.position = position;
            g.transform.rotation = rotation;
            if (parent != null) g.transform.SetParent(parent);
            foreach (var c in prefab.Components)
            {
                if (c is Transform) continue;
                var copy = g.Add(c.GetType());
                foreach (var f in Methods.Public(c.GetType())) f.SetValue(copy, f.GetValue(c));
            }
            foreach (var c in g.Components.ToArray())
                if (c is MonoBehaviour m) { Methods.Call(m, "Awake"); World.Starting.Add(m); }
            return g;
        }
    }

    public class Component : Object
    {
        public GameObject gameObject;
        public Transform transform => gameObject.transform;
        public T GetComponent<T>() where T : Component => gameObject.GetComponent<T>();
        public T GetComponentInChildren<T>() where T : Component => gameObject.GetComponent<T>();
        public void GetComponentsInChildren<T>(List<T> list) where T : Component
        {
            list.Clear();
            void Walk(Transform t)
            {
                if (!t.gameObject.activeSelf) return;
                var c = t.gameObject.GetComponent<T>();
                if (c != null) list.Add(c);
                foreach (Transform k in t.Children) Walk(k);
            }
            Walk(transform);
        }
        public void SetParent(Transform t, bool keep = true) => transform.SetParent(t);
    }
    public class Behaviour : Component { public bool enabled = true; public bool isActiveAndEnabled => enabled && !Destroyed && gameObject.activeSelf; }
    public class MonoBehaviour : Behaviour { }

    public class GameObject : Object
    {
        public readonly List<Component> Components = new();
        public readonly Transform transform;
        public bool activeSelf = true;
        public bool Lenient; // parts of the menus: whatever is asked for exists
        public GameObject() { transform = new Transform { gameObject = this }; Components.Add(transform); }
        public void SetActive(bool on) => activeSelf = on;
        public Component Add(Type t) { var c = (Component)Activator.CreateInstance(t); c.gameObject = this; Components.Add(c); return c; }
        public T AddComponent<T>() where T : Component { var c = (T)Add(typeof(T)); Methods.Call(c, "Awake"); return c; }
        public T GetComponent<T>() where T : Component
        {
            foreach (var c in Components) if (c is T t && !c.Destroyed) return t;
            return Lenient ? (T)Add(typeof(T)) : null;
        }
        public T GetComponentInChildren<T>() where T : Component => GetComponent<T>();
        public static GameObject Find(string n) => null;
    }

    public class Transform : Component, IEnumerable
    {
        public readonly List<Transform> Children = new();
        public Transform parent;
        public Vector3 position, localPosition, localScale;
        public Quaternion rotation;
        public Quaternion localRotation { get => rotation; set => rotation = value; }
        public void SetParent(Transform t, bool keep = true) { parent?.Children.Remove(this); parent = t; if (t is not null) t.Children.Add(this); }
        public void Rotate(float x, float y, float z) => rotation.z += z;
        public void Rotate(Vector3 v) => rotation.z += v.z;
        public Transform Find(string n)
        {
            foreach (var c in Children) if (c.gameObject.name == n) return c;
            var g = new GameObject { name = n, Lenient = true };
            g.transform.SetParent(this);
            return g.transform;
        }
        public IEnumerator GetEnumerator() => Children.ToArray().GetEnumerator();
    }
    public class RectTransform : Transform { public Vector2 anchoredPosition, sizeDelta; }

    public struct Quaternion { public float z; public static Quaternion Euler(float x, float y, float z) => new() { z = z }; }

    public struct Vector2
    {
        public float x, y;
        public Vector2(float x, float y) { this.x = x; this.y = y; }
        public static Vector2 zero => new(0, 0);
        public static Vector2 up => new(0, 1);
        public static Vector2 down => new(0, -1);
        public static Vector2 left => new(-1, 0);
        public static Vector2 right => new(1, 0);
        public static Vector2 negativeInfinity => new(float.NegativeInfinity, float.NegativeInfinity);
        public float magnitude => MathF.Sqrt(x * x + y * y);
        public float sqrMagnitude => x * x + y * y;
        public static Vector2 operator +(Vector2 a, Vector2 b) => new(a.x + b.x, a.y + b.y);
        public static Vector2 operator -(Vector2 a, Vector2 b) => new(a.x - b.x, a.y - b.y);
        public static Vector2 operator *(Vector2 a, float f) => new(a.x * f, a.y * f);
        public static Vector2 operator *(float f, Vector2 a) => new(a.x * f, a.y * f);
        public static Vector2 operator /(Vector2 a, float f) => new(a.x / f, a.y / f);
        public static bool operator ==(Vector2 a, Vector2 b) { float x = a.x - b.x, y = a.y - b.y; return x * x + y * y < 9.99999944E-11f; }
        public static bool operator !=(Vector2 a, Vector2 b) => !(a == b);
        public override bool Equals(object o) => o is Vector2 v && v.x == x && v.y == y;
        public override int GetHashCode() => HashCode.Combine(x, y);
        public static implicit operator Vector3(Vector2 v) => new(v.x, v.y, 0);
        public static implicit operator Vector2(Vector3 v) => new(v.x, v.y);
    }

    public struct Vector3
    {
        public float x, y, z;
        public Vector3(float x, float y, float z) { this.x = x; this.y = y; this.z = z; }
        public static Vector3 zero => new(0, 0, 0);
        public static Vector3 operator +(Vector3 a, Vector3 b) => new(a.x + b.x, a.y + b.y, a.z + b.z);
    }

    public struct Vector2Int
    {
        public int x, y;
        public Vector2Int(int x, int y) { this.x = x; this.y = y; }
        public static Vector2Int zero => new(0, 0);
        public static Vector2Int up => new(0, 1);
        public static Vector2Int down => new(0, -1);
        public static Vector2Int left => new(-1, 0);
        public static Vector2Int right => new(1, 0);
        public static Vector2Int operator -(Vector2Int a, Vector2Int b) => new(a.x - b.x, a.y - b.y);
        public static bool operator ==(Vector2Int a, Vector2Int b) => a.x == b.x && a.y == b.y;
        public static bool operator !=(Vector2Int a, Vector2Int b) => !(a == b);
        public override bool Equals(object o) => o is Vector2Int v && v == this;
        public override int GetHashCode() => HashCode.Combine(x, y);
        public static implicit operator Vector2(Vector2Int v) => new(v.x, v.y);
    }

    public static class Mathf
    {
        public const float Rad2Deg = 57.29578f;
        public static float Atan2(float y, float x) => (float)Math.Atan2(y, x);
        public static float Abs(float v) => Math.Abs(v);
        public static int RoundToInt(float v) => (int)Math.Round(v);
        public static int Clamp(int v, int a, int b) => v < a ? a : v > b ? b : v;
        public static float Clamp01(float v) => v < 0 ? 0 : v > 1 ? 1 : v;
        public static float Min(float a, float b) => a < b ? a : b;
        public static int Max(int a, int b) => a > b ? a : b;
    }

    public static class Time { public static float time, deltaTime, unscaledTime, unscaledDeltaTime, timeScale = 1; }

    public static class Random
    {
        public static uint State = 1;
        static uint Next() { State ^= State << 13; State ^= State >> 17; State ^= State << 5; return State; }
        public static int Range(int min, int max) => max <= min ? min : min + (int)(Next() % (uint)(max - min));
        public static float Range(float min, float max) => min + (float)((Next() >> 8) / 16777216.0) * (max - min);
    }

    public static class Debug { public static void LogWarning(object o) => Log(o); public static void Log(object o, Object c = null)
        {
            // A level without Kye, or with a row that is too short, is fine. Anything else is not expected.
            if (o is string s && (s == "NO KYE !!!" || s.StartsWith("[InsertLevel] System.IndexOutOfRange"))) return;
            throw new Exception("logged: " + o);
        } }
    public static class Application { public static string version = "", persistentDataPath = ""; public static void Quit() { } public static void OpenURL(string s) { } }
    public class Camera : Behaviour { public Vector3 ScreenToWorldPoint(Vector2 v) => v; }
    public class Canvas : Behaviour { }
    public class Sprite : Object { }
    public class SpriteRenderer : Component { public Sprite sprite; public Color color; }
    public struct Color { public float r, g, b, a; }
    public struct Color32 { public byte r, g, b, a; }
    [AttributeUsage(AttributeTargets.All)] public class HideInInspector : Attribute { }
    [AttributeUsage(AttributeTargets.All, AllowMultiple = true)] public class Header : Attribute { public Header(string s) { } }
    [AttributeUsage(AttributeTargets.All)] public class RangeAttribute : Attribute { public RangeAttribute(float a, float b) { } }
    [AttributeUsage(AttributeTargets.All)] public class DefaultExecutionOrder : Attribute { public DefaultExecutionOrder(int i) { } }
}

namespace UnityEngine.UI
{
    public struct Navigation { public enum Mode { None, Explicit } public Mode mode; public Selectable selectOnUp, selectOnDown, selectOnLeft, selectOnRight; }
    public class Selectable : MonoBehaviour { public Navigation navigation; public bool interactable; }
    public class ClickEvent { public void AddListener(Action a) { } }
    public class Button : Selectable { public ClickEvent onClick = new(); }
    public class Toggle : Selectable { public bool isOn; }
    public class Image : MonoBehaviour { public Color color; public Sprite sprite; }
}
namespace UnityEngine.EventSystems
{
    public class EventSystem : MonoBehaviour
    {
        public static EventSystem current = new() { alreadySelecting = false };
        public bool alreadySelecting; public GameObject currentSelectedGameObject;
        public void SetSelectedGameObject(GameObject g) { }
    }
}
namespace TMPro
{
    public class TMP_Text : UnityEngine.MonoBehaviour { public string text = ""; }
    public class TMP_InputField : UnityEngine.UI.Selectable { public string text = ""; }
}
namespace SimpleFileBrowser
{
    public static class FileBrowser
    {
        public enum PickMode { Files }
        public class Filter { public Filter(string a, string b) { } }
        public static void SetFilters(bool a, Filter f) { }
        public static void SetDefaultFilter(string s) { }
        public static void ShowLoadDialog(Action<string[]> a, Action b, PickMode m, bool c, string d) { }
    }
}
namespace UnityEngine.InputSystem.Controls
{
    public class ButtonControl { public bool isPressed, wasPressedThisFrame, wasReleasedThisFrame; }
    public class Vector2Control { public Vector2 Value; public Vector2 ReadValue() => Value; }
    public class StickControl { public ButtonControl up = new(), down = new(), left = new(), right = new(); }
    public class TouchControl { public ButtonControl press = new(); public Vector2Control position = new(); }
}
namespace UnityEngine.InputSystem
{
    using Controls;
    public class Keyboard
    {
        public static Keyboard current = new();
        public ButtonControl anyKey = new(), rKey = new(), wKey = new(), aKey = new(), sKey = new(), dKey = new(),
            upArrowKey = new(), downArrowKey = new(), leftArrowKey = new(), rightArrowKey = new(),
            numpad1Key = new(), numpad2Key = new(), numpad3Key = new(), numpad4Key = new(), numpad6Key = new(), numpad7Key = new(), numpad8Key = new(), numpad9Key = new();
    }
    public class Mouse { public static Mouse current = new(); public ButtonControl leftButton = new(), rightButton = new(); public Vector2Control position = new(), scroll = new(), delta = new(); }
    public class Gamepad { public static Gamepad current; public StickControl dpad = new(), leftStick = new(), rightStick = new(); }
    public class Joystick { public static Joystick current; public StickControl stick; }
    public class Touchscreen { public static Touchscreen current; public TouchControl primaryTouch; }
}
namespace UnityEngine { public static class Screen { public static int width = 1000; } }

// Parts of the game that have nothing to do with the rules.
public class AppController : UnityEngine.MonoBehaviour
{
    public static AppController Instance = new();
    public SettingsV3 settings = new();
    public void Save() { }
}
public class AudioManager
{
    public static AudioManager Instance = new();
    static void Add(int n) => UnityEngine.World.Events.Add((n, 0, 0));
    public void PlayDiamondPickup() => Add(3);
    public void PlayLevelComplete() => Add(4);
    public void PlaySploderBoom() => Add(5);
    public void PlayPlayerDeath() => Add(6);
    public void PlayPop() => Add(7);
    public void PlayBlackhole() => Add(8);
    public void PlayTrackerKill() => Add(9);
}
public static class KyeAnalytics
{
    public static bool enabled;
    public static void LevelStarted(object o, string s) { }
    public static void RandomLevel(object o, string s) { }
    public static void LevelRestarted(object o, string s) { }
    public static void LevelComplete(object o, string s) { }
    public static void LevelFailed(object o, string s) { }
}
public class LevelEditor : UnityEngine.MonoBehaviour { public bool IsPlaying, IsEditing; public void LoadLevel(string s) { } }
public class LevelItem : UnityEngine.MonoBehaviour { public string b64; public TMPro.TMP_Text bestTimeText; }
public class ScrollRectX : UnityEngine.MonoBehaviour { public void Scroll(float f) { } }
public class FadeAndDestroy : UnityEngine.MonoBehaviour { }
public class InputFieldNavigator { public enum Dir { Left, Down } public void Tick(object f, params Dir[] d) { } }
